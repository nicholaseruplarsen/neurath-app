"""Recover named CSS pairs from Rust &str tables in a 64-bit Mach-O."""
import hashlib, json, re, struct, sys
from pathlib import Path
binary, output = map(Path, sys.argv[1:3]); b = binary.read_bytes()
if b[:4] != b'\xcf\xfa\xed\xfe': raise ValueError('Expected little-endian 64-bit Mach-O')
segments=[]; p=32
for _ in range(struct.unpack_from('<I', b, 16)[0]):
    cmd,size=struct.unpack_from('<II',b,p)
    if cmd==0x19:
        name,va,vs,off,length=struct.unpack_from('<16sQQQQ',b,p+8)
        if off+length>len(b): raise ValueError('Segment exceeds file')
        segments.append((name.rstrip(b'\0'),va,off,length))
    if size<8 or p+size>len(b): raise ValueError('Invalid load command')
    p+=size

def file_offset(address, length):
    return next((o+address-v for _,v,o,z in segments if v<=address and address+length<=v+z),None)

assets=[]; seen=set(); output.mkdir(parents=True,exist_ok=True)
# Static stylesheet tables contain (name pointer, name length, CSS pointer,
# CSS length). Names and bodies need not be adjacent in the binary. Follow
# both pointers and preserve exact lengths, including trailing CSS comments.
for segment,_,off,length in segments:
    if segment not in (b'__DATA',b'__DATA_CONST'): continue
    for at in range(off, off+length-31, 8):
        name_addr,name_len,css_addr,css_len=struct.unpack_from('<QQQQ',b,at)
        if not (5<=name_len<=80 and 20<=css_len<=500000): continue
        name_at=file_offset(name_addr,name_len); css_at=file_offset(css_addr,css_len)
        if name_at is None or css_at is None: continue
        raw_name=b[name_at:name_at+name_len]
        if not re.fullmatch(rb'[a-z][a-z0-9-]*\.css',raw_name): continue
        data=b[css_at:css_at+css_len]
        try: css=data.decode('utf-8')
        except UnicodeDecodeError: continue
        if '{' not in css or '}' not in css: continue
        name=raw_name.decode(); digest=hashlib.sha256(data).hexdigest()
        if (name,digest) in seen: continue
        filename=name if not any(k[0]==name for k in seen) else name[:-4]+'-'+str(css_at)+'.css'
        seen.add((name,digest));(output/filename).write_bytes(data)
        assets.append(dict(name=name,file=filename,tableOffset=at,fileOffset=css_at,length=css_len,virtualAddress=hex(css_addr),sha256=digest))
if not assets: raise ValueError('No named CSS pointer pairs recovered')
print(json.dumps(assets,indent=2))
