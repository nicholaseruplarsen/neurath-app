export type FollowState =
  | { state: 'off'; reason: string }
  | { state: 'up-to-date'; head: string; checkedAt: string }
  | { state: 'pulled'; head: string; pulled: number; checkedAt: string }
  | { state: 'needs-install'; head: string; behind: number; checkedAt: string }
  | { state: 'not-on-main'; head: string; branch: string; checkedAt: string }
  | { state: 'dirty'; head: string; checkedAt: string }
  | { state: 'diverged'; head: string; ahead: number; behind: number; checkedAt: string }
  | { state: 'error'; head: string | null; error: string; checkedAt: string }
