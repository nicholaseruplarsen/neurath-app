// Loaded into Electron's main process on macOS (src/main/native-text.ts): Apple's autocorrect and inline
// predictions in the app's text fields, as TextEdit has them.
//
// Chromium's text view, RenderWidgetHostViewCocoa, has half of Apple's autocorrect flow: after each typed
// character it asks NSSpellChecker for substitutions at the caret and shows Apple's correction bubble, applied
// when the next change arrives from the page. It asks only for text replacements, quotes and dashes, and
// NSSpellChecker's batch check never returns spelling corrections, so this patch adds them the way TextEdit
// makes them:
//   - a misspelled word is corrected when it ends (space or punctuation), at once, to NSSpellChecker's
//     correction, and never while it is still being typed;
//   - Chromium's own bubbles (text replacements) are applied only if the page has reported back since it showed and the word under it is still
//     the one it was made for. Chromium applied it to whatever stood at its old range, so a word typed on
//     while the page lagged became "runningng".
// Words inside `code` or a ``` block, names like "useEffect", acronyms without vowels ("npm"), and "/model",
// "@agent", "foo.ts" are left alone.
//
// Inline predictions ("Show inline predictive text"): Chromium never asks for them, and the system hands
// them over as marked text, which Chromium would type into the page as a composition. So the view asks for
// one after each change and draws it as grey text after the caret, over the page; what is typed into it
// reaches the page from the marked text the system sends (see setMarkedText). Tab takes it, as in TextEdit.
//
// Settings (⌘,) turns either off while the app runs: the backend writes the `neurath.text-input` defaults
// domain, which this reads at each use (macOS keeps it in memory and hands this process changes at once).
//
// Node calls napi_register_module_v1 when it loads the file; the patch is made there, once.

#import <AppKit/AppKit.h>
#import <CoreText/CoreText.h>
#import <dlfcn.h>
#import <objc/message.h>
#import <objc/runtime.h>

typedef NSTextCheckingTypes (*TypesImp)(id, SEL);
typedef void (*VoidImp)(id, SEL);
typedef NSArray *(*CheckImp)(id, SEL, NSString *, NSRange, NSTextCheckingTypes, NSDictionary *, NSInteger, NSOrthography **, NSInteger *);
typedef void (*AcceptImp)(id, SEL, NSString *, NSTextCheckingResult *, NSUInteger);
typedef void (*KeyImp)(id, SEL, NSEvent *, BOOL);
typedef void (*EventImp)(id, SEL, NSEvent *);
typedef void (*MarkImp)(id, SEL, id, NSRange, NSRange);
typedef BOOL (*BoolImp)(id, SEL);

static TypesImp allowedImp, enabledImp;
static VoidImp requestImp, suggestionsImp, unmarkImp;
static CheckImp checkImp;
static AcceptImp acceptImp;
static KeyImp keyImp;
static EventImp mouseImp, scrollImp;
static MarkImp markImp;
static BoolImp resignImp;
static ptrdiff_t selectionIvar = -1, offsetIvar = -1, counterIvar = -1;

static NSUserDefaults *flags;
/** Settings' switch `key` (Autocorrect, Predictions); on until it is first turned off. */
static BOOL flagOn(NSString *key) {
  id v = [flags objectForKey:key];
  return v ? [v boolValue] : YES;
}

static const NSTextCheckingTypes SingleCompletion = 1ULL << 29; // AppKit's inline-completion type (WebKit's SPI)

// ---------------------------------------------------------------------------------------------------------
// The view's state, from its ivars.

/** The caret, absolute; NSNotFound while text is selected. */
static NSUInteger caretOf(id view) {
  const uint32_t *range = (const uint32_t *)((char *)(__bridge void *)view + selectionIvar); // gfx::Range: start_, end_
  return range[0] == range[1] ? range[0] : NSNotFound;
}
static size_t offsetOf(id view) { return *(const size_t *)((char *)(__bridge void *)view + offsetIvar); }
/** Goes up each time the page reports its text and selection. */
static NSUInteger counterOf(id view) { return *(const NSUInteger *)((char *)(__bridge void *)view + counterIvar); }

/** The page's text around the caret, as the view last heard it, and where it starts. */
static NSString *textOf(id view, NSUInteger *start) {
  NSRange actual = NSMakeRange(NSNotFound, 0);
  NSAttributedString *s = [view attributedSubstringForProposedRange:NSMakeRange(0, 1u << 30) actualRange:&actual];
  if (!s || actual.location == NSNotFound) return nil;
  *start = actual.location;
  return s.string;
}

// ---------------------------------------------------------------------------------------------------------
// Autocorrect.

// While the view's requestTextSubstitutions runs: the caret, as an index into the text it checks.
static NSUInteger caret = NSNotFound;
// What the last checks looked at, by the view's change counter then, so a bubble is applied only to the word
// it was made for: @[text, offset].
static NSMutableDictionary<NSNumber *, NSArray *> *checked;
static size_t checkedOffset;
static NSUInteger checkedCounter;
// The word the last key ended, corrected, to apply once requestTextSubstitutions returns.
static NSTextCheckingResult *immediate;
// The characters of the last key typed in the view.
static NSString *lastKey;

// Chromium allows nothing in password and autocorrect="off" fields, and no quotes or dashes where spellcheck
// is off; correction goes only where quotes are allowed, so it honours both.
static NSTextCheckingTypes allowedTypes(id self, SEL cmd) {
  NSTextCheckingTypes types = allowedImp(self, cmd);
  return (types & NSTextCheckingTypeQuote) ? (types | NSTextCheckingTypeCorrection) : types;
}

static NSTextCheckingTypes enabledTypes(id self, SEL cmd) {
  NSTextCheckingTypes types = enabledImp(self, cmd);
  return NSSpellChecker.isAutomaticSpellingCorrectionEnabled && flagOn(@"Autocorrect") ? (types | NSTextCheckingTypeCorrection) : types;
}

static NSString *baseLanguage(NSString *lang) {
  return [lang componentsSeparatedByCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"-_"]][0];
}

/** The user's language for `lang` as detected, or nil: short Danish often reads as Norwegian. */
static NSString *usableLanguage(NSString *lang) {
  if (!lang.length || [lang isEqualToString:@"und"]) return nil;
  NSMutableSet *mine = [NSMutableSet set];
  for (NSString *l in NSLocale.preferredLanguages) [mine addObject:baseLanguage(l)];
  NSString *base = baseLanguage(lang);
  if ([mine containsObject:base]) return lang;
  if (([base isEqualToString:@"nb"] || [base isEqualToString:@"nn"] || [base isEqualToString:@"no"]) && [mine containsObject:@"da"]) return @"da";
  return nil;
}

static NSUInteger count(NSString *s, NSString *of) {
  return [s componentsSeparatedByString:of].count - 1;
}

/** Whether text[at] is inside `code` or a ``` block. */
static BOOL inCode(NSString *text, NSUInteger at) {
  NSString *before = [text substringToIndex:at];
  NSUInteger fences = count(before, @"```");
  return fences % 2 == 1 || (count(before, @"`") - 3 * fences) % 2 == 1;
}

/** The word ending at `end`, if it is one autocorrect may touch; location NSNotFound if not. */
static NSRange wordEndingAt(NSString *text, NSUInteger end) {
  NSRange none = NSMakeRange(NSNotFound, 0);
  if (end == 0 || end > text.length) return none;
  NSCharacterSet *letters = NSCharacterSet.letterCharacterSet;
  if (end < text.length && [letters characterIsMember:[text characterAtIndex:end]]) return none;
  NSUInteger start = end;
  while (start > 0) {
    unichar c = [text characterAtIndex:start - 1];
    BOOL apostrophe = (c == '\'' || c == 0x2019) && start > 1 && [letters characterIsMember:[text characterAtIndex:start - 2]];
    if (![letters characterIsMember:c] && !apostrophe) break;
    start--;
  }
  if (end - start < 2) return none;
  if (start > 0) {
    unichar p = [text characterAtIndex:start - 1];
    BOOL opens = [NSCharacterSet.whitespaceAndNewlineCharacterSet characterIsMember:p] || p == '(' || p == '[' || p == '"' || p == 0x201C || p == 0x2018 || p == 0x201E;
    if (!opens) return none;
  }
  NSRange range = NSMakeRange(start, end - start);
  NSString *word = [text substringWithRange:range];
  if ([[word substringFromIndex:1] rangeOfCharacterFromSet:NSCharacterSet.uppercaseLetterCharacterSet].location != NSNotFound) return none;
  NSCharacterSet *vowels = [NSCharacterSet characterSetWithCharactersInString:@"aeiouyæøåäöüéèàáíóú"];
  if ([word.lowercaseString rangeOfCharacterFromSet:vowels].location == NSNotFound) return none;
  if (inCode(text, start)) return none;
  return range;
}

/** NSSpellChecker's correction for the word at `range`, or nil. */
static NSTextCheckingResult *correctionFor(NSSpellChecker *checker, NSString *text, NSRange range, NSInteger tag) {
  NSOrthography *orthography = nil;
  [checker checkString:text range:NSMakeRange(0, text.length) types:NSTextCheckingTypeOrthography options:nil inSpellDocumentWithTag:tag orthography:&orthography wordCount:NULL];
  NSString *lang = usableLanguage(orthography.dominantLanguage);
  if (!lang) return nil;
  NSString *word = [text substringWithRange:range];
  if ([checker checkSpellingOfString:word startingAt:0 language:lang wrap:NO inSpellDocumentWithTag:tag wordCount:NULL].location == NSNotFound) return nil;
  NSString *fix = [checker correctionForWordRange:range inString:text language:lang inSpellDocumentWithTag:tag];
  if (!fix.length || [fix isEqualToString:word]) return nil;
  // A fix that changes the first letter is a different word more often than a typo ("worktree", "corktree").
  if ([[fix substringToIndex:1] caseInsensitiveCompare:[word substringToIndex:1]] != NSOrderedSame) return nil;
  NSMutableArray *others = [NSMutableArray array];
  for (NSString *g in [checker guessesForWordRange:range inString:text language:lang inSpellDocumentWithTag:tag]) {
    if (![g isEqualToString:fix] && others.count < 3) [others addObject:g];
  }
  return [NSTextCheckingResult correctionCheckingResultWithRange:range replacementString:fix alternativeStrings:others];
}

static NSArray *checkString(id self, SEL cmd, NSString *text, NSRange range, NSTextCheckingTypes types, NSDictionary *options, NSInteger tag,
                            NSOrthography **orthography, NSInteger *wordCount) {
  if (caret == NSNotFound) return checkImp(self, cmd, text, range, types, options, tag, orthography, wordCount);
  checked[@(checkedCounter)] = @[ [text copy], @(checkedOffset) ];
  [checked removeObjectForKey:@(checkedCounter - 8)];
  BOOL correct = (types & NSTextCheckingTypeCorrection) && caret <= text.length && flagOn(@"Autocorrect");
  NSArray *results = checkImp(self, cmd, text, range, types & ~NSTextCheckingTypeCorrection, options, tag, orthography, wordCount);
  if (!correct) return results;
  NSUInteger at = caret;
  caret = NSNotFound; // the checks below call this again; those are ordinary calls
  if (at >= 2) {
    // The key just typed ended a word: correct it now, as TextEdit does. Only if that key is the last one
    // typed; if more followed, the page is ahead of this text and the word's range may be stale.
    NSString *ended = [text substringWithRange:NSMakeRange(at - 1, 1)];
    NSRange word = wordEndingAt(text, at - 1);
    if ([@" .,;:!?" containsString:ended] && word.location != NSNotFound && [lastKey isEqualToString:ended] &&
        ![self preventsAutocorrectionBeforeString:ended language:nil]) {
      immediate = correctionFor(self, text, word, tag);
    }
  }
  caret = at;
  return results;
}

static void requestTextSubstitutions(id self, SEL cmd) {
  NSUInteger at = caretOf(self);
  size_t offset = offsetOf(self);
  caret = (at != NSNotFound && at >= offset) ? at - offset : NSNotFound;
  checkedOffset = offset;
  checkedCounter = counterOf(self);
  immediate = nil;
  requestImp(self, cmd);
  caret = NSNotFound;
  NSTextCheckingResult *fix = immediate;
  immediate = nil;
  if (fix) [self insertText:fix.replacementString replacementRange:NSMakeRange(fix.range.location + offset, fix.range.length)];
}

// Called when a bubble goes away, with its word if it was taken. Applies it only if the page has reported
// back since the bubble showed (so the view's text is not behind the page) and the word under it is the one it
// was made for; tells NSSpellChecker the answer, so it learns as in TextEdit.
static void didAccept(id self, SEL cmd, NSString *accepted, NSTextCheckingResult *correction, NSUInteger change) {
  NSArray *then = checked[@(change)];
  NSString *text = then[0];
  NSUInteger offset = [then[1] unsignedIntegerValue];
  if (!text || correction.range.location < offset || NSMaxRange(correction.range) - offset > text.length) return;
  NSString *word = [text substringWithRange:NSMakeRange(correction.range.location - offset, correction.range.length)];
  NSString *now = [self attributedSubstringForProposedRange:correction.range actualRange:NULL].string;
  if (accepted && change != counterOf(self) && [now isEqualToString:word]) acceptImp(self, cmd, accepted, correction, change);
  if (correction.resultType == NSTextCheckingTypeCorrection) {
    [NSSpellChecker.sharedSpellChecker recordResponse:(accepted ? NSCorrectionResponseAccepted : NSCorrectionResponseRejected)
                                         toCorrection:correction.replacementString
                                              forWord:word
                                             language:nil
                               inSpellDocumentWithTag:0];
  }
}

// ---------------------------------------------------------------------------------------------------------
// Inline predictions.

@interface NeurathPredictionView : NSView
@property(nonatomic, copy) NSAttributedString *text;
@end
@implementation NeurathPredictionView
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (void)drawRect:(NSRect)dirty { [self.text drawAtPoint:NSZeroPoint]; }
@end

static NeurathPredictionView *ghost;
static NSString *ghostText;            // the prediction drawn after the caret, or nil
static NSUInteger ghostCaret = NSNotFound;
static BOOL predicting;                // the input system shows a prediction through marked text
static NSUInteger typedStart;          // where the word it completes starts
static NSString *typed;                // the part of it typed so far, as the page has it
static BOOL dismissing;                // the input system takes its prediction back
static NSInteger predictionRequest;
static NSString *completionAttribute;
static NSFont *(^ghostFont)(CGFloat);

static void hideGhost(void) {
  [ghost removeFromSuperview];
  ghostText = nil;
  ghostCaret = NSNotFound;
}

static void showGhost(NSView *view, NSString *text, NSUInteger at) {
  NSWindow *window = view.window;
  if (!text.length || at == NSNotFound || !window) return hideGhost();
  NSRect screen = [(id)view firstRectForCharacterRange:NSMakeRange(at, 0) actualRange:NULL];
  if (screen.size.height <= 0) return hideGhost();
  NSRect caretRect = [view convertRect:[window convertRectFromScreen:screen] fromView:nil];
  NSFont *unit = ghostFont(1);
  CGFloat size = caretRect.size.height / MAX(unit.ascender - unit.descender, 0.5);
  NSFont *font = ghostFont(MIN(MAX(size, 9), 40));
  NSString *line = [text stringByReplacingOccurrencesOfString:@"\n" withString:@" "];
  NSAttributedString *s = [[NSAttributedString alloc] initWithString:line
                                                          attributes:@{NSFontAttributeName : font, NSForegroundColorAttributeName : NSColor.tertiaryLabelColor}];
  CGFloat width = MIN(ceil(s.size.width) + 2, NSMaxX(view.bounds) - NSMinX(caretRect));
  CGFloat height = ceil(s.size.height);
  if (width <= 0) return hideGhost();
  CGFloat y = view.isFlipped ? NSMinY(caretRect) : NSMaxY(caretRect) - height;
  if (!ghost) ghost = [[NeurathPredictionView alloc] initWithFrame:NSZeroRect];
  ghost.text = s;
  ghost.frame = NSMakeRect(NSMinX(caretRect) + 1, y, width, height);
  if (ghost.superview != view) [view addSubview:ghost];
  [ghost setNeedsDisplay:YES];
  ghostText = text;
  ghostCaret = at;
}


static void dismissPrediction(void) {
  hideGhost();
  predicting = NO;
  NSSpellChecker *checker = NSSpellChecker.sharedSpellChecker;
  SEL dismiss = sel_registerName("dismissInlinePrediction");
  if ([checker respondsToSelector:dismiss]) {
    dismissing = YES;
    ((void (*)(id, SEL))objc_msgSend)(checker, dismiss);
    dismissing = NO;
  }
}

static BOOL hasCompletion(id string) {
  if (![string isKindOfClass:NSAttributedString.class]) return NO;
  NSAttributedString *s = string;
  __block BOOL found = NO;
  [s enumerateAttribute:completionAttribute inRange:NSMakeRange(0, s.length) options:0 usingBlock:^(id value, NSRange r, BOOL *stop) {
    if ([value respondsToSelector:@selector(boolValue)] && [value boolValue]) found = *stop = YES;
  }];
  return found;
}


// The input system hands its prediction over as marked text with the completion attribute: the whole word,
// with the selection after the part already typed. While it shows, AppKit's correction panel takes the keys
// typed (NSCorrectionPanel _interceptEvents) and reports each as the same marked text with the selection one
// further, and the word as typed or accepted, without the attribute, when it ends; the view never gets them
// as keys. So the page gets the typed part from each, here (as WebKit's setWritingSuggestion does), and the
// rest is drawn after it.
static void setMarkedText(id self, SEL cmd, id string, NSRange selected, NSRange replacement) {
  BOOL completion = hasCompletion(string);
  if (!completion && !predicting) return markImp(self, cmd, string, selected, replacement);
  NSString *s = [string isKindOfClass:NSAttributedString.class] ? [string string] : string;
  if (dismissing) { // taken back: what it says is not typed
    predicting = NO;
    return hideGhost();
  }
  if (!predicting) {
    NSUInteger at = caretOf(self);
    typedStart = replacement.location != NSNotFound ? replacement.location : at;
    NSUInteger length = replacement.location != NSNotFound ? replacement.length : 0;
    typed = length ? ([self attributedSubstringForProposedRange:NSMakeRange(typedStart, length) actualRange:NULL].string ?: @"") : @"";
    predicting = YES;
  }
  NSUInteger split = (selected.location != NSNotFound && selected.location <= s.length) ? selected.location : s.length;
  NSString *now = [s substringToIndex:split];
  if (![now isEqualToString:typed]) {
    if ([now hasPrefix:typed]) {
      [self insertText:[now substringFromIndex:typed.length] replacementRange:NSMakeRange(typedStart + typed.length, 0)];
    } else {
      [self insertText:now replacementRange:NSMakeRange(typedStart, typed.length)];
    }
    typed = now;
  }
  if (completion) {
    showGhost(self, [s substringFromIndex:split], typedStart + split);
  } else {
    predicting = NO;
    hideGhost();
  }
}

static void unmarkText(id self, SEL cmd) {
  if (!predicting) return unmarkImp(self, cmd);
  predicting = NO;
  hideGhost();
}

/** After each change the page reports (Chromium's requestTextSuggestions): asks for a prediction at the caret. */
static void requestTextSuggestions(id self, SEL cmd) {
  suggestionsImp(self, cmd);
  NSUInteger at = caretOf(self);
  if (predicting) { // the page catching up with what was typed into the prediction
    if (ghostText && at == ghostCaret) showGhost(self, ghostText, at);
    return;
  }
  if (ghostText) hideGhost();
  NSInteger request = ++predictionRequest;
  if (!flagOn(@"Predictions")) return;
  if (@available(macOS 14.0, *)) {
    if (!NSSpellChecker.isAutomaticInlinePredictionEnabled || at == NSNotFound) return;
  } else {
    return;
  }
  if (!(allowedTypes(self, sel_registerName("allowedTextCheckingTypes")) & NSTextCheckingTypeQuote)) return; // password, autocorrect or spellcheck off
  NSUInteger start = 0;
  NSString *text = textOf(self, &start);
  if (!text || at <= start || at - start > text.length) return;
  NSUInteger local = at - start;
  // At the end of a line, after text, outside code: where TextEdit predicts.
  NSCharacterSet *newlines = NSCharacterSet.newlineCharacterSet;
  if (local < text.length && ![newlines characterIsMember:[text characterAtIndex:local]]) return;
  if ([newlines characterIsMember:[text characterAtIndex:local - 1]] || inCode(text, local)) return;
  NSUInteger counter = counterOf(self);
  __weak id view = self;
  [NSSpellChecker.sharedSpellChecker
      requestCandidatesForSelectedRange:NSMakeRange(local, 0)
                               inString:text
                                  types:NSTextCheckingTypeSpelling | NSTextCheckingTypeReplacement | NSTextCheckingTypeCorrection | SingleCompletion
                                options:@{@"GenerateInlinePredictions" : @YES} /* NSTextCheckingGenerateInlinePredictionsKey */
                 inSpellDocumentWithTag:0
                      completionHandler:^(NSInteger sequence, NSArray<NSTextCheckingResult *> *candidates) {
                        dispatch_async(dispatch_get_main_queue(), ^{
                          id v = view;
                          if (!v || request != predictionRequest || counterOf(v) != counter || caretOf(v) != at || !candidates.count) return;
                          NSWindow *w = [v window];
                          if (!w.isKeyWindow || w.firstResponder != v) return;
                          NSMutableArray *shifted = [NSMutableArray arrayWithCapacity:candidates.count];
                          for (NSTextCheckingResult *c in candidates) [shifted addObject:[c resultByAdjustingRangesWithOffset:start]];
                          if (@available(macOS 14.0, *)) [NSSpellChecker.sharedSpellChecker showInlinePredictionForCandidates:shifted client:v];
                        });
                      }];
}

// Keys typed while a prediction shows go to AppKit's correction panel, not here (see setMarkedText).
static void keyEvent(id self, SEL cmd, NSEvent *event, BOOL equivalent) {
  if (event.type == NSEventTypeKeyDown && !equivalent) lastKey = event.characters;
  keyImp(self, cmd, event, equivalent);
}

static void mouseEvent(id self, SEL cmd, NSEvent *event) {
  NSEventType t = event.type;
  if ((ghostText || predicting) && (t == NSEventTypeLeftMouseDown || t == NSEventTypeRightMouseDown || t == NSEventTypeOtherMouseDown)) dismissPrediction();
  mouseImp(self, cmd, event);
}

static void scrollWheel(id self, SEL cmd, NSEvent *event) {
  if (ghostText || predicting) dismissPrediction();
  scrollImp(self, cmd, event);
}

static BOOL resignFirstResponder(id self, SEL cmd) {
  if (ghostText || predicting) dismissPrediction();
  return resignImp(self, cmd);
}

static NSInteger inlinePredictionType(id self, SEL cmd) {
  return 2; // NSTextInputTraitTypeYes: the system still applies the user's setting.
}

/** The app's text font (Inter) from the file NEURATH_TEXT_FONT names, for the prediction; else the system font. */
static void loadFont(void) {
  const char *path = getenv("NEURATH_TEXT_FONT");
  NSData *data = path ? [NSData dataWithContentsOfFile:@(path)] : nil;
  CFArrayRef found = data ? CTFontManagerCreateFontDescriptorsFromData((__bridge CFDataRef)data) : NULL;
  CTFontDescriptorRef descriptor = NULL; // the variable font's regular instance
  for (CFIndex i = 0; found && i < CFArrayGetCount(found) && !descriptor; i++) {
    NSFontDescriptor *d = (__bridge NSFontDescriptor *)CFArrayGetValueAtIndex(found, i);
    NSNumber *weight = [d objectForKey:NSFontTraitsAttribute][NSFontWeightTrait];
    if (!weight || fabs(weight.doubleValue) < 0.01) descriptor = (CTFontDescriptorRef)CFRetain((__bridge CFTypeRef)d);
  }
  if (found) CFRelease(found);
  ghostFont = ^NSFont *(CGFloat size) {
    NSFont *f = descriptor ? (__bridge_transfer NSFont *)CTFontCreateWithFontDescriptor(descriptor, size, NULL) : nil;
    return f ?: [NSFont systemFontOfSize:size];
  };
}

// ---------------------------------------------------------------------------------------------------------

static ptrdiff_t ivarOffset(Class cls, const char *name, const char *typeHas) {
  Ivar ivar = class_getInstanceVariable(cls, name);
  const char *type = ivar ? ivar_getTypeEncoding(ivar) : NULL;
  return (type && strstr(type, typeHas)) ? ivar_getOffset(ivar) : -1;
}

static BOOL has(Class cls, const char *name) { return class_getInstanceMethod(cls, sel_registerName(name)) != NULL; }

static IMP swap(Class cls, const char *name, IMP to) {
  return method_setImplementation(class_getInstanceMethod(cls, sel_registerName(name)), to);
}

static int patch(void) {
  Class view = objc_getClass("RenderWidgetHostViewCocoa");
  if (!view) return 0;
  int done = 0;
  selectionIvar = ivarOffset(view, "_textSelectionRange", "Range");
  offsetIvar = ivarOffset(view, "_availableTextOffset", "Q");
  counterIvar = ivarOffset(view, "_availableTextChangeCounter", "Q");
  Method check = class_getInstanceMethod(NSSpellChecker.class, @selector(checkString:range:types:options:inSpellDocumentWithTag:orthography:wordCount:));
  BOOL state = selectionIvar >= 0 && offsetIvar >= 0 && counterIvar >= 0 && has(view, "attributedSubstringForProposedRange:actualRange:");
  if (state && check && has(view, "allowedTextCheckingTypes") && has(view, "enabledTextCheckingTypes") && has(view, "requestTextSubstitutions") &&
      has(view, "didAcceptReplacementString:forTextCheckingResult:withChangeNumber:") && has(view, "keyEvent:wasKeyEquivalent:")) {
    checked = [NSMutableDictionary dictionary];
    checkImp = (CheckImp)method_setImplementation(check, (IMP)checkString);
    requestImp = (VoidImp)swap(view, "requestTextSubstitutions", (IMP)requestTextSubstitutions);
    acceptImp = (AcceptImp)swap(view, "didAcceptReplacementString:forTextCheckingResult:withChangeNumber:", (IMP)didAccept);
    allowedImp = (TypesImp)swap(view, "allowedTextCheckingTypes", (IMP)allowedTypes);
    enabledImp = (TypesImp)swap(view, "enabledTextCheckingTypes", (IMP)enabledTypes);
    keyImp = (KeyImp)swap(view, "keyEvent:wasKeyEquivalent:", (IMP)keyEvent);
    done |= 1;
  }
  void *attribute = dlsym(RTLD_DEFAULT, "NSTextCompletionAttributeName");
  completionAttribute = attribute ? *(NSString *__unsafe_unretained *)attribute : @"NSTextCompletion";
  if ((done & 1) && has(view, "requestTextSuggestions") && has(view, "setMarkedText:selectedRange:replacementRange:") && has(view, "unmarkText") &&
      has(view, "mouseEvent:") && has(view, "scrollWheel:") && has(view, "resignFirstResponder") &&
      [NSSpellChecker instancesRespondToSelector:@selector(showInlinePredictionForCandidates:client:)]) {
    loadFont();
    suggestionsImp = (VoidImp)swap(view, "requestTextSuggestions", (IMP)requestTextSuggestions);
    markImp = (MarkImp)swap(view, "setMarkedText:selectedRange:replacementRange:", (IMP)setMarkedText);
    unmarkImp = (VoidImp)swap(view, "unmarkText", (IMP)unmarkText);
    mouseImp = (EventImp)swap(view, "mouseEvent:", (IMP)mouseEvent);
    scrollImp = (EventImp)swap(view, "scrollWheel:", (IMP)scrollWheel);
    resignImp = (BoolImp)swap(view, "resignFirstResponder", (IMP)resignFirstResponder);
    Protocol *traits = objc_getProtocol("NSTextInputTraits");
    if (traits) class_addProtocol(view, traits);
    class_addMethod(view, sel_registerName("inlinePredictionType"), (IMP)inlinePredictionType, "q@:");
    done |= 2;
  }
  return done;
}

void *napi_register_module_v1(void *env, void *exports) {
  static int patched = -1;
  if (patched < 0) {
    flags = [[NSUserDefaults alloc] initWithSuiteName:@"neurath.text-input"];
    patched = patch();
    // Settings reads this to tell whether the switches take effect in the running app.
    if (patched) [flags setInteger:getpid() forKey:@"PatchPid"];
    NSLog(@"Neurath text input: autocorrect %@, inline predictions %@", (patched & 1) ? @"on" : @"unavailable in this Chromium",
          (patched & 2) ? @"on" : @"unavailable in this Chromium");
  }
  return exports;
}
