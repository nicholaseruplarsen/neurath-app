type WorkerKind = 'codex' | 'claude-code' | 'glm' | 'deepseek'
export type Actor = 'claude' | 'codex' | 'owner' | 'glm' | 'deepseek'

export type LedgerStep = 'created' | 'dispatched' | 'acknowledged' | 'executed' | 'reviewed'
export type StepState = 'done' | 'active' | 'pending' | 'unconfirmed' | 'failed'

export interface Assignment {
  id: string
  title: string
  worker: WorkerKind
  workerLabel: string
  sessionId: string
  providerId: string
  ledger: Record<LedgerStep, StepState>
  status: 'running' | 'review' | 'unconfirmed' | 'blocked' | 'done'
  statusLabel: string
  updated: string
  conversationId?: string
}

export const LEDGER_STEPS: LedgerStep[] = ['created', 'dispatched', 'acknowledged', 'executed', 'reviewed']

export const objective = {
  id: 'ISS-12',
  title: 'Lower val bpb below 0.985 on the 124M baseline',
  owner: 'Claude',
  started: 'Started Oct 7 · 31 runs · 14.2 of 40 GPU-hours spent',
  benchmark: 'FineWeb-edu val, 10M tokens, bpb',
  direction: 'lower is better',
  baseline: '1.0124 (r-031, 3 seeds)',
  evaluation: '3 seeds, same data order, same eval tokens',
  budget: '40 GPU-hours · 48 h wall clock',
  acceptance: 'mean over 3 seeds beats best by at least 0.002 and std < 0.003'
}

export const assignments: Assignment[] = [
  {
    id: 'ISS-18',
    title: 'Sweep muon lr warmup on the 124M config',
    worker: 'codex',
    workerLabel: 'Codex',
    sessionId: 'as_7f3c2a',
    providerId: '019a6c1e-4b7d-7e21-9f30-2c8d5a1e44b0',
    ledger: { created: 'done', dispatched: 'done', acknowledged: 'done', executed: 'active', reviewed: 'pending' },
    status: 'running',
    statusLabel: 'Running r-048, step 3.1k of 5k',
    updated: '2 min ago',
    conversationId: 'conv-codex-18'
  },
  {
    id: 'ISS-19',
    title: 'Re-run r-047 with seeds 2 and 3',
    worker: 'codex',
    workerLabel: 'Codex',
    sessionId: 'as_91be04',
    providerId: '019a6c2f-0d11-7c4a-8e72-6b19f0c3d7a2',
    ledger: { created: 'done', dispatched: 'unconfirmed', acknowledged: 'pending', executed: 'pending', reviewed: 'pending' },
    status: 'unconfirmed',
    statusLabel: 'Delivery unconfirmed',
    updated: '9 min ago'
  },
  {
    id: 'ISS-17',
    title: 'Add value-embedding ablation to the eval script',
    worker: 'claude-code',
    workerLabel: 'Claude Code',
    sessionId: 'as_4d0e7b',
    providerId: 'c2f1a9e4-3b6d-4f0a-9c8e-71d2b5a0e6f3',
    ledger: { created: 'done', dispatched: 'done', acknowledged: 'done', executed: 'done', reviewed: 'active' },
    status: 'review',
    statusLabel: 'Waiting for Claude’s review',
    updated: '24 min ago'
  },
  {
    id: 'ISS-16',
    title: 'Profile dataloader stalls on the 8×H100 box',
    worker: 'glm',
    workerLabel: 'GLM 5.3',
    sessionId: 'as_2a77c1',
    providerId: 'glm-sess-58d1e0',
    ledger: { created: 'done', dispatched: 'done', acknowledged: 'done', executed: 'failed', reviewed: 'pending' },
    status: 'blocked',
    statusLabel: 'Blocked: needs SSH key for the box',
    updated: '1 h ago'
  }
]

export const changes = [
  { when: '2 min', text: 'r-047 finished: 0.9861 bpb on seed 1', kind: 'result' as const },
  { when: '11 min', text: 'You took over the Codex session for ISS-18 and resumed it after the OOM', kind: 'human' as const },
  { when: '18 min', text: 'r-046 validated on 3 seeds: 0.9874 ± 0.0011', kind: 'result' as const },
  { when: '40 min', text: 'r-045 diverged at step 1.2k (lr 0.04); kept as a failed run', kind: 'failure' as const }
]

export const blocked = [
  { what: 'ISS-19 delivery unconfirmed', why: 'codex-bridge exited 0 but no turn was observed in the session', action: 'Resend or open session' },
  { what: 'ISS-16 dataloader profile', why: 'GLM worker needs SSH access to the 8×H100 box', action: 'Grant access' }
]

export const best = {
  validated: { run: 'r-046', value: '0.9874', spread: '± 0.0011 · 3 seeds', note: 'muon, lr warmup 250, value embeds' },
  latest: { run: 'r-047', value: '0.9861', spread: '1 seed only', note: 'not validated yet; seeds 2–3 in ISS-19' }
}

export const nextSteps = [
  'Validate r-047 on seeds 2 and 3 once ISS-19 delivery is confirmed',
  'If r-047 holds, sweep warmup 150–350 around it (ISS-18)',
  'Otherwise revert to r-046 and try the value-embedding ablation (ISS-17)'
]

export const sidebarSessions = {
  inProgress: [
    { id: 'conv-codex-18', title: 'Muon lr warmup sweep', worker: 'Codex', live: true },
    { id: 'conv-cc-17', title: 'Value-embedding ablation', worker: 'Claude Code', live: true },
    { id: 'conv-glm-16', title: 'Dataloader stalls', worker: 'GLM 5.3', live: false }
  ],
  previous: [
    { id: 'conv-codex-14', title: 'Baseline reproduction r-031', worker: 'Codex' },
    { id: 'conv-codex-11', title: 'Tokenizer throughput', worker: 'Codex' },
    { id: 'conv-ds-9', title: 'Eval harness port', worker: 'DeepSeek' }
  ]
}

export type TranscriptItem =
  | { kind: 'message'; from: Actor; via?: string; time: string; body: string[]; label?: string }
  | { kind: 'tool'; name: string; args: string; time: string; status: 'ok' | 'error'; output: string[] }
  | { kind: 'event'; time: string; text: string }

export const conversation = {
  id: 'conv-codex-18',
  title: 'Sweep muon lr warmup on the 124M config',
  issue: 'ISS-18',
  worker: 'Codex',
  app: 'Codex.app',
  providerThreadId: '019a6c1e-4b7d-7e21-9f30-2c8d5a1e44b0',
  harnessRecord: 'as_7f3c2a',
  capture: 'trax run codex · PTY capture',
  owner: 'Codex',
  ownerSince: 'since 06:31',
  started: 'Oct 9, 05:58',
  turns: 14,
  tokens: '182k in · 21k out',
  transcript: [
    {
      kind: 'message',
      from: 'claude',
      label: 'Assignment ISS-18 · as delivered',
      time: '05:58',
      body: [
        'Sweep the muon lr warmup on configs/124m.yaml. Keep everything else fixed, including data order and eval tokens.',
        'Run warmup in {150, 250, 350} for 5k steps each on one seed and log val bpb every 250 steps to Runlog.',
        'Done means: three runs recorded, each linked to its config and checkpoint, and a one-paragraph comparison against r-046. Do not change the eval script.'
      ]
    },
    { kind: 'event', time: '05:58', text: 'Dispatched via trax send · acknowledged by Codex at 05:58:04' },
    {
      kind: 'message',
      from: 'codex',
      time: '05:59',
      body: ['Starting with warmup 150. I’ll reuse the r-046 launcher and only override optimizer.muon.warmup_steps.']
    },
    {
      kind: 'tool',
      name: 'shell',
      args: 'python train.py --config configs/124m.yaml optimizer.muon.warmup_steps=150 --seed 1',
      time: '05:59',
      status: 'error',
      output: ['step 1180 | loss 3.412 | 412 ms/step', 'torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB (GPU 3; 79.1 GiB total)']
    },
    {
      kind: 'message',
      from: 'codex',
      time: '06:24',
      body: ['OOM at step 1180. I can halve the micro-batch and double grad accumulation, which keeps the effective batch identical.']
    },
    {
      kind: 'message',
      from: 'owner',
      via: 'from Codex.app',
      time: '06:30',
      body: ['Use micro-batch 16 with grad-accum 8 and keep the activation checkpointing flag off, it slows things down too much.']
    },
    { kind: 'event', time: '06:31', text: 'Ownership handed to you, then back to Codex at 06:31 · recorded on as_7f3c2a' },
    {
      kind: 'tool',
      name: 'shell',
      args: 'python train.py --config configs/124m.yaml optimizer.muon.warmup_steps=150 train.micro_batch=16 train.grad_accum=8 --seed 1',
      time: '06:32',
      status: 'ok',
      output: ['step 5000 | val bpb 0.9861 | 398 ms/step', 'logged r-047 to runlog experiment EXP-47']
    },
    {
      kind: 'message',
      from: 'claude',
      label: 'Review',
      time: '06:46',
      body: [
        'r-047 beats r-046 on seed 1 (0.9861 vs 0.9874 mean), but one seed is not evidence under our acceptance rule. I’ve filed ISS-19 for seeds 2 and 3.',
        'Continue with warmup 250 and 350 using the same micro-batch settings.'
      ]
    },
    { kind: 'message', from: 'codex', time: '06:47', body: ['Running warmup 250 as r-048 now. Step 3.1k of 5k.'] }
  ] as TranscriptItem[]
}

export const graphRoots = [
  { id: 'Issue#12', title: 'H12: Muon warmup controls early loss spikes', count: 31, age: '2m' },
  { id: 'Issue#9', title: 'H09: Value embeddings help at 124M', count: 18, age: '24m' },
  { id: 'Issue#7', title: 'H07: Dataloader stalls cap throughput', count: 9, age: '1h' },
  { id: 'Issue#5', title: 'H05: Longer context hurts bpb per token', count: 12, age: '6h' },
  { id: 'Issue#3', title: 'H03: Tokenizer swap is neutral', count: 6, age: '13h' },
  { id: 'Issue#1', title: 'H00: Frozen baseline scoreboard', count: 4, age: '16h' }
]

interface FileNode {
  name: string
  dir?: boolean
  open?: boolean
  depth: number
  git?: 'modified' | 'untracked'
  agent?: Actor
  selected?: boolean
}

export const fileTree: FileNode[] = [
  { name: '.github', dir: true, depth: 0, git: 'modified' },
  { name: 'artifacts', dir: true, depth: 0 },
  { name: 'configs', dir: true, open: true, depth: 0, git: 'modified' },
  { name: 'campaign-20261001', dir: true, depth: 1 },
  { name: 'cv-base.ini', depth: 1 },
  { name: 'leader-1024x2-2b.ini', depth: 1 },
  { name: 'snr-base.ini', depth: 1, git: 'untracked' },
  { name: 'docs', dir: true, depth: 0, git: 'modified' },
  { name: 'infra', dir: true, open: true, depth: 0, git: 'modified' },
  { name: 'box_setup.sh', depth: 1 },
  { name: 'eval_loop.sh', depth: 1 },
  { name: 'exp.py', depth: 1 },
  { name: 'queue.sh', depth: 1, git: 'modified', agent: 'claude' },
  { name: 'queue_guard.sh', depth: 1, git: 'untracked' },
  { name: 'snr_eval.py', depth: 1, git: 'modified', agent: 'codex', selected: true },
  { name: 'snr_pick.py', depth: 1, git: 'untracked' },
  { name: 'sync.sh', depth: 1 },
  { name: 'vast.py', depth: 1 },
  { name: 'pufferlib', dir: true, depth: 0 },
  { name: 'tests', dir: true, open: true, depth: 0 },
  { name: 'test_snr_eval.py', depth: 1, git: 'untracked', agent: 'codex' },
  { name: 'test_queue.py', depth: 1 }
]

export const codeLines = [
  '#!/usr/bin/env python3',
  '"""GPU head-to-head evaluation for the signal-to-noise study."""',
  '',
  'import itertools, re, subprocess, sys',
  'from pathlib import Path',
  '',
  'ROOT = Path(__file__).resolve().parents[1]',
  'CKPT = ROOT / "pufferlib/checkpoints/generals_compc"',
  'ANCHORS = ROOT / "artifacts/anchors"',
  'OUT = ROOT / "runs/eval/snr.tsv"',
  'GAMES = 4000',
  '',
  '',
  'def done():',
  '    if not OUT.exists():',
  '        return set()',
  '    return {tuple(l.split("\\t")[1:3]) for l in OUT.read_text().splitlines() if l}',
  '',
  '',
  'def match(a, b, label, seen, games=GAMES):',
  '    if (str(a), str(b)) in seen:',
  '        return',
  '    cmd = ["python3", "infra/exp.py", "snr_match", "--config", "configs/snr-base.ini",',
  '           "--binary", "puffer_c128l4n", "--mode", "match"]',
  '    out = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=900).stdout',
  '    m = re.search(r"CUDA_EVAL .*score=([0-9.]+) .*games=(\\d+)", out)',
  '    if not m:',
  '        print(f"match failed: {a} vs {b}", file=sys.stderr)',
  '        return'
]

export const editingLines = [24, 25, 26]
export const pendingEdit = {
  line: 25,
  author: 'Codex',
  text: '    out = run_with_retry(cmd, cwd=ROOT, timeout=900, retries=2)',
  note: 'Retry a timed-out match twice before marking it failed'
}

export interface TaskGroup {
  name: string
  tasks: { id: string; state: 'verified' | 'progress' | 'failing' | 'todo' }[]
}

function tasks(prefix: string, verified: number, progress: number, failing: number, todo: number) {
  const out: TaskGroup['tasks'] = []
  let n = 1
  for (let i = 0; i < verified; i++) out.push({ id: `${prefix}-${n++}`, state: 'verified' })
  for (let i = 0; i < progress; i++) out.push({ id: `${prefix}-${n++}`, state: 'progress' })
  for (let i = 0; i < failing; i++) out.push({ id: `${prefix}-${n++}`, state: 'failing' })
  for (let i = 0; i < todo; i++) out.push({ id: `${prefix}-${n++}`, state: 'todo' })
  return out
}

export const taskGroups: TaskGroup[] = [
  { name: 'infra/snr_eval.py', tasks: tasks('snr', 22, 3, 1, 6) },
  { name: 'infra/queue.sh', tasks: tasks('queue', 14, 2, 0, 4) },
  { name: 'configs', tasks: tasks('cfg', 18, 0, 0, 2) },
  { name: 'pufferlib', tasks: tasks('puf', 30, 1, 2, 9) },
  { name: 'tests', tasks: tasks('test', 11, 2, 1, 3) }
]

export const layers = [
  { name: 'AppShell', depth: 0 },
  { name: 'Sidebar', depth: 1 },
  { name: 'OverviewScreen', depth: 1 },
  { name: 'ObjectiveHeader', depth: 2 },
  { name: 'AssignmentCard', depth: 2, selected: true },
  { name: 'LedgerSteps', depth: 3 },
  { name: 'StatusChip', depth: 3 },
  { name: 'BestResultCard', depth: 2 },
  { name: 'ActivityFeed', depth: 2 }
]

export const changeRequests = [
  { id: 'CR-8', title: 'Make the ledger steps animate as each state lands', state: 'preview' as const, agent: 'Claude Code', diff: '+42 -6', file: 'components/Ledger.tsx' },
  { id: 'CR-7', title: 'Tighten AssignmentCard padding to 14px', state: 'merged' as const, agent: 'You', diff: 'tokens.json', file: 'tokens.json' },
  { id: 'CR-6', title: 'Show GPU-hours next to every run row', state: 'ci' as const, agent: 'Codex', diff: '+18 -2', file: 'screens/Experiments.tsx' }
]
