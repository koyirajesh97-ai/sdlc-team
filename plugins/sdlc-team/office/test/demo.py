"""Fill a folder with a realistic simulated day for the live office, to try it without running a team.
Usage: python3 office/test/demo.py <folder>  then  tools/sdlc-office --root <folder> --open"""
import json, os, sys, random, datetime, subprocess

random.seed(11)
root = sys.argv[1]
sd = os.path.join(root, 'docs', 'sdlc')
for d in ['people', 'live', 'stories', 'qa/evidence/QA-001', 'qa/evidence/QA-002', 'architecture', 'releases', 'bugs', 'meetings']:
    os.makedirs(os.path.join(sd, d), exist_ok=True)
NOW = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
def at(minutes_ago):
    return (NOW - datetime.timedelta(minutes=minutes_ago)).strftime('%Y-%m-%dT%H:%M:%SZ')

P = [  # id, name, title, base, squad, level, stack
    ('ceo', 'Elena Varga', 'Chief Executive Officer', 'ceo', 'exec', 'Executive', 'Strategy, budgets, priorities'),
    ('hr-manager', 'Mia Thompson', 'HR Manager', 'hr-manager', 'hr', 'Senior', 'Hiring, people operations'),
    ('delivery-lead', 'Nora Lindqvist', 'Delivery Lead', 'delivery-lead', 'lead', 'Lead', 'Scrum, delivery'),
    ('product-owner', 'Daniel Okafor', 'Product Owner', 'product-owner', 'product', 'Senior', 'Product discovery'),
    ('market-researcher', 'Leo Park', 'Market Researcher', 'market-researcher', 'product', 'Mid', 'Competitor analysis'),
    ('requirements-analyst', 'Hannah Weiss', 'Business Analyst', 'requirements-analyst', 'product', 'Senior', 'Stories, acceptance criteria'),
    ('ux-designer', 'Sofia Reyes', 'UX Designer', 'ux-designer', 'product', 'Senior', 'Figma, accessibility'),
    ('solution-architect', 'Marcus Bell', 'System Architect', 'solution-architect', 'eng', 'Principal', 'AWS, Java, event-driven'),
    ('ravi-menon', 'Ravi Menon', 'Lead Developer', 'developer', 'eng', 'Lead', 'Java 21, Spring Boot, React'),
    ('asha-rao', 'Asha Rao', 'Java Developer II', 'developer', 'eng', 'II', 'Java 21, Spring Boot 3, PostgreSQL'),
    ('tomas-novak', 'Tomas Novak', 'UI Developer', 'developer', 'eng', 'I', 'React 19, TypeScript, CSS'),
    ('emily-carter', 'Emily Carter', 'Junior Developer', 'developer', 'eng', 'Junior', 'Java, SQL'),
    ('kenji-sato', 'Kenji Sato', 'Data Engineer', 'developer', 'data', 'Senior', 'Python, dbt, Airflow'),
    ('code-reviewer', 'Grace Liu', 'Senior Developer', 'code-reviewer', 'eng', 'Senior', 'Java, code review'),
    ('qa-engineer', 'Priya Nair', 'QA Engineer', 'qa-engineer', 'quality', 'Senior', 'Playwright, API testing'),
    ('isabel-santos', 'Isabel Santos', 'QA Analyst', 'qa-engineer', 'quality', 'Mid', 'Test design, exploratory'),
    ('security-reviewer', 'Omar Haddad', 'Security Engineer', 'security-reviewer', 'quality', 'Senior', 'OWASP, threat modelling'),
    ('devops-engineer', 'Lucas Martin', 'DevOps Engineer', 'devops-engineer', 'release', 'Senior', 'AWS, Terraform, GitHub Actions'),
    ('tech-writer', 'Chloe Dubois', 'Technical Writer', 'tech-writer', 'release', 'Mid', 'Docs, release notes'),
    ('uat-tester', 'Ben Adler', 'UAT Tester', 'uat-tester', 'product', 'Mid', 'Caseworker workflows'),
]
NAME = {p[0]: p[1] for p in P}
for pid, name, title, base, squad, level, stack in P:
    with open(os.path.join(sd, 'people', pid + '.md'), 'w') as f:
        f.write(f"---\nid: {pid}\nname: {name}\ntitle: {title}\nbase: {base}\nsquad: {squad}\nlevel: {level}\nstack: {stack}\nstatus: {'offboarded' if pid == 'market-researcher' else 'active'}\n---\n\n# {name} — {title}\n\nEnd-to-end expert in {stack}.\n\n## Learning log\n- {NOW.date()}: read the latest release notes for {stack.split(',')[0]}.\n")

ev, tools = [], []
def e(mins, actor, typ, title=None, **kw):
    d = {'ts': at(mins), 'actor': actor, 'type': typ}
    if title: d['title'] = title
    d.update(kw); ev.append(d)
MODEL = {'solution-architect': 'opus', 'product-owner': 'opus', 'code-reviewer': 'opus', 'security-reviewer': 'opus', 'ravi-menon': 'opus'}
aid = [0]
def run(start, mins, who, now, story=None, base=None, tasks=None, finish=True):
    aid[0] += 1; agent_id = f'a{aid[0]:04d}'
    data = {'agent': who, 'state': 'working', 'now': now}
    if story: data['story'] = story
    if base: data['base'] = base
    if tasks: data['tasks'] = tasks
    e(start, 'delivery-lead', 'status', f'{NAME[who]} working', story=story, data=data)
    e(start - 0.1, base or who, 'run', f'{who} started', data={'phase': 'start', 'agent_id': agent_id, 'agent_type': base or who})
    if finish:
        fam = MODEL.get(who, 'sonnet'); p = {'opus': (5, 25, 6.25, 0.5), 'sonnet': (3, 15, 3.75, 0.3)}[fam]
        i, o, w, r = random.randint(8000, 30000), random.randint(3000, 15000), random.randint(20000, 60000), random.randint(80000, 400000)
        e(start - mins, base or who, 'usage', f'{who} worked {mins}m', data={'agent_id': agent_id, 'agent_type': base or who, 'model': f'claude-{fam}-5-5', 'input': i, 'output': o, 'cache_write': w, 'cache_read': r, 'messages': random.randint(10, 60), 'duration_s': mins * 60, 'cost_usd': round((i * p[0] + o * p[1] + w * p[2] + r * p[3]) / 1e6, 4)})
        e(start - mins - 0.1, 'delivery-lead', 'status', f'{NAME[who]} done', story=story, data={'agent': who, 'state': 'done', 'now': now})
    return agent_id
def tool(mins, agent_id, actor, name, kind, target, dur_s=None, running=False):
    tid = f't{len(tools)}'
    tools.append({'ts': at(mins), 'phase': 'start', 'tool': name, 'kind': kind, 'target': target, 'id': tid, 'agent_id': agent_id, 'actor': actor})
    if not running:
        tools.append({'ts': at(mins - (dur_s or 4) / 60), 'phase': 'end', 'tool': name, 'kind': kind, 'target': target, 'id': tid, 'agent_id': agent_id, 'actor': actor, 'duration_ms': int((dur_s or 4) * 1000)})

S = 380  # the day started ~6h20m ago
e(S, 'delivery-lead', 'session', data={'state': 'start', 'source': 'startup'})
e(S, 'delivery-lead', 'init', 'AI office set up for "case-tracker"')
for pid, name, title, base, squad, level, stack in P:
    if pid != 'delivery-lead':
        e(S - 1, 'delivery-lead', 'hire', f'{name} joined as {title}', data={'role': pid, 'id': pid, 'name': name, 'title': title, 'base': base, 'kind': 'core' if pid == base else 'specialist', 'reason': f'{stack} expertise'})
e(S - 3, 'delivery-lead', 'meeting', 'Kickoff: case-tracker', data={'kind': 'kickoff', 'id': 'kickoff-1', 'participants': [p[0] for p in P]})
for i, (sp, tx) in enumerate([('ceo', 'Welcome, everyone. Our goal this quarter: caseworkers find and export the cases they need in seconds.'),
                              ('product-owner', 'I will have the backlog ready today; search and export come first.'),
                              ('hr-manager', 'Developers join after the architecture is set; I have a Java and a UI profile ready.')]):
    e(S - 4 - i, sp, 'transcript', data={'meeting': 'kickoff-1', 'speaker': sp, 'text': tx})
e(S - 15, 'delivery-lead', 'meeting', data={'kind': 'kickoff', 'id': 'kickoff-1', 'state': 'end'})
a = run(S - 16, 24, 'market-researcher', 'Researching 8 competitors')
tool(S - 18, a, 'market-researcher', 'WebSearch', 'search', 'case management software for child welfare agencies 2026', 3)
tool(S - 21, a, 'market-researcher', 'WebFetch', 'fetch', 'https://www.g2.com/categories/case-management', 6)
e(S - 41, 'market-researcher', 'research', 'Market research: 8 competitors, 3 ways to stand out', ref='docs/sdlc/research.md')
e(S - 42, 'delivery-lead', 'offboard', f'{NAME["market-researcher"]} rolled off', data={'role': 'market-researcher', 'id': 'market-researcher', 'reason': 'Research finished'})
e(S - 40, 'delivery-lead', 'meeting', 'Sprint 1 planning', data={'kind': 'planning', 'id': 'planning-1', 'participants': ['product-owner', 'solution-architect', 'ravi-menon', 'qa-engineer', 'devops-engineer']})
for i, (sp, tx) in enumerate([('product-owner', 'Seven stories for sprint 1: search, filters, case detail, export, audit log, paging and saved searches.'),
                              ('solution-architect', 'Export streams rows; anything over 5,000 rows runs in the background.'),
                              ('ravi-menon', 'Asha takes search and export, Tomas the filters, I take detail and paging.'),
                              ('qa-engineer', 'Isabel writes the scenarios today; I run them on QA after each release train.')]):
    e(S - 41 - i, sp, 'transcript', data={'meeting': 'planning-1', 'speaker': sp, 'text': tx})
e(S - 45, 'delivery-lead', 'meeting', data={'kind': 'planning', 'id': 'planning-1', 'state': 'end'})
e(S - 44, 'product-owner', 'sprint', 'Sprint 1 started', data={'number': 1, 'status': 'active', 'goal': 'Caseworkers can find and export the cases they need', 'stories': ['S-010', 'S-011', 'S-012', 'S-013', 'S-014', 'S-015', 'S-016']})
STORIES = {'S-010': 'Search cases by client name', 'S-011': 'Filter cases by status and county', 'S-012': 'Case detail page', 'S-013': 'Export filtered cases to CSV', 'S-014': 'Audit log for exports', 'S-015': 'Paging for large case lists', 'S-016': 'Saved searches'}
for sid, t, pr in [('S-023', 'Bulk reassign cases to another worker', 'P1'), ('S-024', 'Export history for auditors', 'P2'), ('S-025', 'Dark mode', 'P3'), ('S-026', 'Mobile-friendly case list', 'P2')]:
    e(S - 45, 'product-owner', 'story', f'{sid} {t}', story=sid, data={'status': 'backlog', 'size': 'M', 'priority': pr})
for sid, t in STORIES.items():
    e(S - 45, 'product-owner', 'story', f'{sid} {t}', story=sid, data={'status': 'todo', 'size': random.choice(['S', 'M', 'M', 'L'])})
OWN = {'S-010': 'asha-rao', 'S-011': 'tomas-novak', 'S-012': 'ravi-menon', 'S-013': 'asha-rao', 'S-014': 'kenji-sato', 'S-015': 'ravi-menon', 'S-016': 'emily-carter'}
for sid, who in OWN.items():
    e(S - 46, 'delivery-lead', 'assign', f'{sid} → {NAME[who]}', data={'ticket': sid, 'to': who, 'kind': 'story', 'title': STORIES[sid], 'status': 'todo'})
    e(S - 46, 'delivery-lead', 'branch', f'feature/{who}/{sid.lower()}', data={'name': f'feature/{who}/{sid.lower()}', 'owner': who})

# standup with transcript
e(S - 50, 'delivery-lead', 'meeting', 'Daily standup', data={'kind': 'standup', 'id': 'standup-d1', 'participants': [p[0] for p in P if p[0] not in ('market-researcher', 'code-reviewer')]})
LINES = [('delivery-lead', 'Morning all. Sprint 1 goal is search and export for caseworkers. Quick round, please.'),
         ('ravi-menon', 'I take S-012 and then paging in S-015. I will pair with Emily on saved searches after lunch.'),
         ('asha-rao', 'S-010 search first, then the CSV export in S-013. The export needs the audit hook Kenji is building.'),
         ('kenji-sato', 'Audit log table and the export events pipeline for S-014. No blockers.'),
         ('tomas-novak', 'Filters UI for S-011, plus the accessible table component everyone will reuse.'),
         ('isabel-santos', 'I am writing the QA scenario catalog for all seven stories, 20 to 30 scenarios per ticket.'),
         ('qa-engineer', 'I will run the scenarios on the QA environment after each release-train deploy and attach evidence.'),
         ('solution-architect', 'Tech spec v0.2 is updated with the export service. I will review the stack after standup and raise stories for Sprint 2.'),
         ('security-reviewer', 'Exports contain PII. I need a decision on masking before S-013 can ship.'),
         ('delivery-lead', 'Thanks. Omar, I will put the masking question to Sai. Let us go.')]
for i, (sp, tx) in enumerate(LINES):
    e(S - 51 - i * 0.6, sp, 'transcript', data={'meeting': 'standup-d1', 'speaker': sp, 'text': tx})
e(S - 58, 'delivery-lead', 'meeting', data={'kind': 'standup', 'id': 'standup-d1', 'state': 'end'})

# morning work
a = run(S - 60, 30, 'solution-architect', 'Daily tech review: stack and designs')
tool(S - 62, a, 'solution-architect', 'WebSearch', 'search', 'Spring Boot 3.5 release notes virtual threads', 4)
tool(S - 66, a, 'solution-architect', 'Edit', 'file', 'docs/sdlc/architecture/technical-specification.md', 2)
e(S - 90, 'solution-architect', 'spec_update', 'Technical spec v0.3: export service, audit events', ref='docs/sdlc/architecture/technical-specification.md', data={'version': '0.3'})
e(S - 91, 'solution-architect', 'learn', 'Daily learning: Spring Boot 3.5, PostgreSQL 18', data={'id': 'solution-architect', 'topics': ['Spring Boot 3.5', 'PostgreSQL 18']})
a = run(S - 62, 40, 'isabel-santos', 'Writing QA scenarios for Sprint 1', base='qa-engineer')
for k, sid in enumerate(['S-010', 'S-011', 'S-012']):
    e(S - 70 - k * 8, 'isabel-santos', 'qa_ticket', f'Second inspection for {sid}', ref=f'docs/sdlc/qa/QA-00{k + 1}.md', data={'id': f'QA-00{k + 1}', 'story': sid, 'scenarios': [24, 27, 22][k], 'status': 'ready', 'owner': 'qa-engineer'})
for sid, who, start, mins in [('S-010', 'asha-rao', 64, 55), ('S-011', 'tomas-novak', 64, 70), ('S-012', 'ravi-menon', 64, 60), ('S-014', 'kenji-sato', 66, 80)]:
    e(S - start, 'delivery-lead', 'story', f'{sid} {STORIES[sid]}', story=sid, data={'status': 'in_progress'})
    a = run(S - start, mins, who, f'Build {sid}', story=sid)
    for j in range(5):
        tool(S - start - 3 - j * 9, a, who, random.choice(['Edit', 'Write', 'Bash', 'Grep']), random.choice(['file', 'file', 'shell', 'search-code']),
             random.choice([f'src/main/java/gov/cases/{sid.lower()}/CaseController.java', 'src/ui/components/CaseTable.tsx', './mvnw -q test', 'npm run test -- --run', 'CaseRepository']), random.randint(2, 40))
    e(S - start - mins + 2, who, 'commit', f'feat({sid}): {STORIES[sid].lower()}', story=sid, data={'sha': ''.join(random.choice('0123456789abcdef') for _ in range(7)), 'branch': f'feature/{who}/{sid.lower()}'})
    e(S - start - mins, 'delivery-lead', 'story', f'{sid} {STORIES[sid]}', story=sid, data={'status': 'review'})
e(S - 140, 'code-reviewer', 'review', 'Approved S-010 and S-012 with 3 suggestions', data={'verdict': 'approved'})
for sid in ['S-010', 'S-011', 'S-012']:
    e(S - 145, 'delivery-lead', 'merge', f'Merged feature/{OWN[sid]}/{sid.lower()} into develop (branch kept)', story=sid, data={'branch': f'feature/{OWN[sid]}/{sid.lower()}', 'into': 'develop'})
    e(S - 146, 'delivery-lead', 'story', f'{sid} {STORIES[sid]}', story=sid, data={'status': 'testing'})
e(S - 147, 'delivery-lead', 'rebase', 'Rebased 3 feature branches on develop', data={'onto': 'develop', 'branches': ['feature/asha-rao/s-013', 'feature/ravi-menon/s-015', 'feature/emily-carter/s-016']})
a = run(S - 150, 25, 'devops-engineer', 'Release train: deploy v0.2 to the QA environment')
tool(S - 152, a, 'devops-engineer', 'Bash', 'shell', 'terraform -chdir=infra/qa plan', 38)
tool(S - 158, a, 'devops-engineer', 'Bash', 'shell', 'gh workflow run deploy-qa.yml -f version=v0.2', 12)
e(S - 175, 'devops-engineer', 'deploy', 'Deployed v0.2 to qa (release train: daily close of 3 stories)', data={'version': 'v0.2', 'env': 'qa', 'result': 'success', 'stories': ['S-010', 'S-011', 'S-012']})
a = run(S - 178, 45, 'qa-engineer', 'QA-001..003 on the QA environment')
tool(S - 180, a, 'qa-engineer', 'WebFetch', 'fetch', 'https://qa.case-tracker.internal/cases?name=garcia', 3)
tool(S - 190, a, 'qa-engineer', 'Bash', 'shell', 'npx playwright test qa/QA-001 --reporter=line', 95)
e(S - 205, 'qa-engineer', 'qa_ticket', 'QA-001 passed on qa', ref='docs/sdlc/qa/QA-001.md', data={'id': 'QA-001', 'story': 'S-010', 'scenarios': 24, 'passed': 24, 'failed': 0, 'status': 'passed', 'env': 'qa', 'evidence': ['docs/sdlc/qa/evidence/QA-001/search-results.png', 'docs/sdlc/qa/evidence/QA-001/report.md']})
e(S - 212, 'qa-engineer', 'qa_ticket', 'QA-002 failed on qa', ref='docs/sdlc/qa/QA-002.md', data={'id': 'QA-002', 'story': 'S-011', 'scenarios': 27, 'passed': 24, 'failed': 3, 'status': 'failed', 'env': 'qa', 'evidence': ['docs/sdlc/qa/evidence/QA-002/county-filter.png']})
e(S - 213, 'qa-engineer', 'bug', 'County filter drops cases with mixed-case county names', story='S-011', ref='docs/sdlc/bugs/BUG-0007.md', data={'id': 'BUG-0007', 'severity': 'high', 'status': 'open'})
e(S - 214, 'delivery-lead', 'assign', 'BUG-0007 → Asha Rao', data={'ticket': 'BUG-0007', 'to': 'asha-rao', 'kind': 'bug', 'title': 'County filter drops mixed-case names', 'status': 'todo'})
e(S - 220, 'qa-engineer', 'qa_ticket', 'QA-003 passed on qa', ref='docs/sdlc/qa/QA-003.md', data={'id': 'QA-003', 'story': 'S-012', 'scenarios': 22, 'passed': 22, 'failed': 0, 'status': 'passed', 'env': 'qa', 'evidence': ['docs/sdlc/qa/evidence/QA-001/report.md']})
for sid in ['S-010', 'S-012']:
    e(S - 222, 'delivery-lead', 'story', f'{sid} {STORIES[sid]}', story=sid, data={'status': 'done'})
e(S - 223, 'delivery-lead', 'story', 'S-011', story='S-011', data={'status': 'in_progress'})
e(S - 226, 'delivery-lead', 'promote', 'Asha Rao promoted to Java Developer II', data={'id': 'asha-rao', 'from': 'Java Developer', 'to': 'Java Developer II', 'reason': '3 stories shipped with zero review rework'})
a = run(S - 228, 20, 'tech-writer', 'Release notes v0.2')
e(S - 248, 'tech-writer', 'release', 'Release notes v0.2', ref='docs/sdlc/releases/v0.2.md', data={'version': 'v0.2', 'status': 'notes'})
e(S - 250, 'product-owner', 'sprint', 'Sprint 2 ready', data={'number': 2, 'status': 'ready', 'goal': 'Supervisors can review and approve exports', 'stories': ['S-017', 'S-018', 'S-019', 'S-020', 'S-021', 'S-022']})

# afternoon — what is happening right now
e(70, 'delivery-lead', 'story', 'S-013', story='S-013', data={'status': 'in_progress'})
e(70, 'delivery-lead', 'story', 'S-015', story='S-015', data={'status': 'in_progress'})
e(70, 'delivery-lead', 'story', 'S-016', story='S-016', data={'status': 'in_progress'})
e(70, 'delivery-lead', 'story', 'S-014', story='S-014', data={'status': 'testing'})
e(30, 'delivery-lead', 'status', 'Omar blocked', data={'agent': 'security-reviewer', 'state': 'blocked', 'now': 'Waiting for a decision on PII masking in CSV exports'})
e(25, 'delivery-lead', 'question', 'Mask client date of birth and SSN in CSV exports, or exclude those columns?', story='S-013', data={'state': 'open', 'to': 'user', 'count': 1})
e(48, 'delivery-lead', 'presence', 'Kenji at lunch', data={'agent': 'kenji-sato', 'state': 'on_break', 'reason': 'Lunch', 'until': at(-22)})
a = run(13, 0, 'ravi-menon', 'Build S-015 paging', story='S-015', finish=False)
tool(12, a, 'ravi-menon', 'Read', 'file', 'src/main/java/gov/cases/paging/PageRequestFactory.java', 1)
tool(9, a, 'ravi-menon', 'Edit', 'file', 'src/main/java/gov/cases/paging/CursorPager.java', 2)
tool(4, a, 'ravi-menon', 'Bash', 'shell', './mvnw -q -pl cases test -Dtest=CursorPagerTest', 41)
tool(1, a, 'ravi-menon', 'Edit', 'file', 'src/main/java/gov/cases/paging/CursorPager.java', running=True)
a = run(7, 0, 'asha-rao', 'CSV export and the county filter fix', story='S-013', finish=False,
        tasks=[{'id': 'S-013', 'title': 'Export filtered cases to CSV'}, {'id': 'BUG-0007', 'title': 'Fix mixed-case county filter'}])
tool(6, a, 'asha-rao', 'Grep', 'search-code', 'equalsIgnoreCase|county', 1)
tool(3, a, 'asha-rao', 'Bash', 'shell', './mvnw -q -pl export test', running=True)
a = run(4, 0, 'tomas-novak', 'Accessible case table component', story='S-011', finish=False)
tool(3.5, a, 'tomas-novak', 'WebSearch', 'search', 'aria-sort table header pattern React 2026', 5)
tool(2, a, 'tomas-novak', 'WebFetch', 'fetch', 'https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/', 7)
tool(0.5, a, 'tomas-novak', 'Edit', 'file', 'src/ui/components/CaseTable.tsx', running=True)
a = run(9, 0, 'emily-carter', 'Saved searches API, pairing with Ravi', story='S-016', base='developer', finish=False)
tool(8, a, 'developer', 'Write', 'file', 'src/main/java/gov/cases/saved/SavedSearch.java', 2)
tool(2, a, 'developer', 'Bash', 'shell', 'git rebase develop', 3)
a = run(15, 0, 'devops-engineer', 'Release train: deploy v0.3 to the dev environment', finish=False)
tool(14, a, 'devops-engineer', 'Bash', 'shell', 'docker build -t case-tracker:v0.3 .', 160)
tool(1, a, 'devops-engineer', 'Bash', 'shell', 'gh workflow run deploy-dev.yml -f version=v0.3', running=True)
a = run(11, 0, 'qa-engineer', 'QA-004 on the dev environment', finish=False)
e(10, 'isabel-santos', 'qa_ticket', 'QA-004 for S-014', ref='docs/sdlc/qa/QA-004.md', data={'id': 'QA-004', 'story': 'S-014', 'scenarios': 26, 'status': 'in_progress', 'env': 'dev', 'owner': 'qa-engineer'})
tool(9, a, 'qa-engineer', 'Bash', 'shell', 'npx playwright test qa/QA-004 --project=chromium', 70)
tool(2, a, 'qa-engineer', 'WebFetch', 'fetch', 'https://dev.case-tracker.internal/audit?export=latest', running=True)
run(10, 6, 'isabel-santos', 'Scenario catalog for Sprint 2 stories', base='qa-engineer')
run(12, 7, 'tech-writer', 'User guide: exporting cases')
run(150, 20, 'hr-manager', 'Hiring plan: one more UI developer for sprint 2')
e(170, 'hr-manager', 'hiring_plan', 'Plan: hire 1 UI Developer for sprint 2', ref='docs/sdlc/people/plans/plan.md', data={'hires': 1})
a = run(55, 0, 'uat-tester', 'UAT walkthrough of search', finish=False)
tool(54, a, 'uat-tester', 'WebFetch', 'fetch', 'https://qa.case-tracker.internal/cases', 4)
# refinement meeting with a presentation, live now
e(9, 'delivery-lead', 'meeting', 'Sprint 2 refinement', data={'kind': 'refinement', 'id': 'refine-s2', 'participants': ['product-owner', 'requirements-analyst', 'ux-designer', 'solution-architect']})
e(8.5, 'ux-designer', 'presentation', 'Approval flow for supervisors', data={'presenter': 'ux-designer', 'topic': 'Approval flow for supervisors', 'meeting': 'refine-s2'})
for i, (sp, tx) in enumerate([
        ('product-owner', 'Sprint 2 is about supervisors approving exports before they leave the system.'),
        ('ux-designer', 'Here is the approval flow: a queue, a side-by-side diff of the export, and approve or send back.'),
        ('requirements-analyst', 'S-018 needs an acceptance criterion for exports over 5,000 rows. Should those always need approval?'),
        ('solution-architect', 'Large exports should run async with a signed download link. I will add that to the tech spec today.'),
        ('product-owner', 'Agreed. Hannah, write it as a separate story, S-022.')]):
    e(8 - i * 1.3, sp, 'transcript', data={'meeting': 'refine-s2', 'speaker': sp, 'text': tx})

ev.sort(key=lambda x: x['ts'])
tools.sort(key=lambda x: x['ts'])
with open(os.path.join(sd, 'activity.jsonl'), 'w') as f:
    for x in ev: f.write(json.dumps(x, separators=(',', ':')) + '\n')
with open(os.path.join(sd, 'live', 'tools.jsonl'), 'w') as f:
    for x in tools: f.write(json.dumps(x, separators=(',', ':')) + '\n')
reset5 = int((NOW + datetime.timedelta(minutes=104)).timestamp()); reset7 = int((NOW + datetime.timedelta(days=3, hours=4)).timestamp())
pct5 = float(os.environ.get('DEMO_5H', '72'))
json.dump({'updated_at': at(0), 'five_hour': {'used_percentage': pct5, 'resets_at': reset5}, 'seven_day': {'used_percentage': 41, 'resets_at': reset7}, 'context_used_percentage': 31, 'model': 'Opus 5.5'}, open(os.path.join(sd, 'live', 'usage.json'), 'w'))
json.dump({'timezone': 'UTC', 'workdays': [0, 1, 2, 3, 4, 5, 6], 'hours': {'start': '00:00', 'end': '23:59'}, 'breaks': [],
           'people': {'code-reviewer': {'leave': [{'from': str(NOW.date()), 'to': str(NOW.date()), 'reason': 'Annual leave'}]}},
           'presence': {'ttl_minutes': {'working': 20, 'idle': 90}}}, open(os.path.join(sd, 'schedule.json'), 'w'), indent=2)
json.dump({'limit_usd': 400, 'period': 'month'}, open(os.path.join(sd, 'budget.json'), 'w'))
docs = {
    'architecture/technical-specification.md': '# Technical specification\n\nVersion 0.3 — updated by Marcus Bell after the daily tech review.\n\n## Stack\n\n| Layer | Choice | Checked |\n|---|---|---|\n| API | Java 21, Spring Boot 3.5 | today |\n| UI | React 19, TypeScript | today |\n| Data | PostgreSQL 18 | today |\n\n## Export service\n\nExports stream rows as CSV. Exports over 5,000 rows run asynchronously and return a signed link.\n\n## Change log\n\n- v0.3: export service, audit events\n- v0.2: search and filter API\n',
    'qa/QA-001.md': '# QA-001 — Second inspection for S-010\n\nEnvironment: qa · 24 scenarios · **passed**\n\n| # | Scenario | Result |\n|---|---|---|\n| 1 | Search by exact client name | Pass |\n| 2 | Search with accents (García) | Pass |\n| 3 | Empty search shows guidance | Pass |\n\nEvidence: ![results](evidence/QA-001/search-results.png)\n',
    'qa/evidence/QA-001/report.md': '# Playwright report\n\n24 passed in 1m 35s on qa.case-tracker.internal\n',
    'bugs/BUG-0007.md': '# BUG-0007 County filter drops mixed-case names\n\nSeverity: high. Found by Priya Nair in QA-002.\n',
    'releases/v0.2.md': '# Release v0.2\n\n- Search cases by client name\n- Case detail page\n- Filter cases by status (county filter fix pending)\n',
    'stories/S-013.md': '# S-013 Export filtered cases to CSV\n\nAs a caseworker I can export the cases I filtered so that I can share them with my supervisor.\n\n## Acceptance criteria\n\n1. The CSV has the same rows as the filtered list.\n2. Client names with commas are quoted.\n',
}
for sid, t in STORIES.items():
    slug = f"{sid}-{t.lower().replace(' ', '-')}"[:40]
    status = {'S-010': 'done', 'S-012': 'done', 'S-011': 'in_progress', 'S-013': 'in_progress', 'S-014': 'testing', 'S-015': 'in_progress', 'S-016': 'in_progress'}[sid]
    docs[f'stories/{slug}.md'] = f'''---
id: {sid}
title: {t}
status: {status}
sprint: 1
size: M
priority: P1
assignees: [{OWN[sid]}]
branch: feature/{OWN[sid]}/{sid.lower()}
---

# {sid} {t}

## Story
As a caseworker, I want to {t[0].lower() + t[1:]} so that I spend less time hunting for cases.

## Acceptance criteria
Status: Final
### US-1 {t}
- AC-1.1 Given a signed-in caseworker, when they {t[0].lower() + t[1:]}, then the result appears within 2 seconds.
- AC-1.2 Given no matching cases, then a clear empty state explains what to try next.

## Requirements notes
### Constraints
No real client data in tests; synthetic cases only.

## Technical design
Status: Approved
### Summary
Server-side query with cursor paging; results streamed to the UI.

## Tasks
| Task | Goal | Owner | Pair? | Status |
|---|---|---|---|---|
| T1 | API endpoint | {OWN[sid]} | no | done |
| T2 | UI | tomas-novak | yes | {"done" if status == "done" else "in progress"} |

## Test results
{"### Run 1 — PASS · unit 112/112 · e2e 9/9" if status == "done" else ""}

## Gates
| Gate | Result | Date | By |
|---|---|---|---|
| G1 Requirements | approved | today | product-owner |

## History
- today — in_progress — {OWN[sid]}
{"- today — done — delivery-lead" if status == "done" else ""}
'''
docs['company/goals.md'] = '# Company goals\n\n1. Caseworkers find and export cases in seconds.\n2. Supervisors approve exports before data leaves the system.\n'
docs['people/plans/plan.md'] = '# Hiring plan\n\n| Person | Title | Stack | Why |\n|---|---|---|---|\n| (new) | UI Developer II | React, TypeScript | Sprint 2 approval flow |\n\n## CEO decision\nApproved.\n'
os.makedirs(os.path.join(sd, 'company'), exist_ok=True); os.makedirs(os.path.join(sd, 'people', 'plans'), exist_ok=True)
for rel, body in docs.items():
    with open(os.path.join(sd, rel), 'w') as f: f.write(body)
# a small PNG as evidence (solid colour)
import zlib, struct
def png(path, w=320, h=180, rgb=(220, 235, 228)):
    raw = b''.join(b'\x00' + bytes(rgb) * w for _ in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))
png(os.path.join(sd, 'qa/evidence/QA-001/search-results.png'))
png(os.path.join(sd, 'qa/evidence/QA-002/county-filter.png'), rgb=(245, 222, 214))
print(f'{len(ev)} events, {len(tools)} tool events')
