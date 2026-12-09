"""Add the later quarter workbooks (officers' colonies, Brar Square, S P Marg, Chanakyapuri, Tilak Bridge block 27 ...) to the
quarters-type<TYPE>.json files that already exist. Safe to run again: a quarter that is already there (same colony + same
quarter number, whatever its type) is NOT added, every such row goes to quarters-extra-duplicates-report.csv.
usage: python3 -I convert_quarters_extra.py <data_dir> <workbook.xlsx> [<workbook.xlsx> ...]"""
import csv, glob, json, os, re, sys, collections, openpyxl

data_dir, books = sys.argv[1], sys.argv[2:]
sp = lambda v: re.sub(r'\s+', ' ', str(v)).strip() if v is not None else ''
norm = lambda s: re.sub(r'[\s\-/]', '', str(s)).lower()

COLONY = {  # spelling used in the sheets -> the name kept in the quarter master
    'sp marg': 'S P Marg', 'brar square': 'Brar Square', 'chankyapuri': 'Chanakyapuri', 'chanakyapuri': 'Chanakyapuri',
    'tilak bridge': 'Tilak Bridge', 'san martin railway officer enclave': 'San Martin Railway Officer Enclave',
    'motibagh member bunglow': 'Motibagh Member Bunglow',
}
POOLS = {'board': 'Board', 'nr': 'NR', 'concor': 'CONCOR', 'rvnl': 'RVNL', 'rites': 'RITES', 'rb': 'RB', 'hq': 'HQ', 'divn.': 'Div', 'div': 'Div'}

def number(colony, block, no):
    n = sp(no)
    n = re.sub(r'\s*-\s*', '-', n)                      # "TV -1" -> "TV-1"
    if colony == 'Brar Square':
        m = re.fullmatch(r'E-?(\d+)/(\d+)', n)
        if m: n = f'E-{m.group(1)}/{m.group(2)}'         # E3/3 -> E-3/3 (the style already loaded)
    if colony == 'S P Marg':
        m = re.fullmatch(r'(\d+)-?([A-Za-z])', n)
        if m: n = f'{m.group(1)}/{m.group(2).upper()}'   # 37A / 18-A -> 37/A (the style already loaded)
    b = sp(block)
    return f'{b}/{n}' if b else n

def status(raw):
    l = raw.lower().strip()
    if l in ('', 'vacant', 'vavant', 'vacated'): return 'vacant', None
    if l == 'occupied': return 'occupied', None
    if 'enviction' in l or 'eviction' in l: return 'occupied', 'Eviction'
    return 'occupied', raw

# what is already loaded
files = {os.path.basename(f)[len('quarters-type'):-5]: f for f in glob.glob(os.path.join(data_dir, 'quarters-type*.json'))}
rows_by_type = {t: json.load(open(f, encoding='utf-8')) for t, f in files.items()}
taken = {}
for t, rows in rows_by_type.items():
    for r in rows: taken.setdefault((r['colony'].lower().strip(), norm(r['number'])), f'Type {t} {r["number"]}')

added, skipped = collections.Counter(), []
for book in books:
    wb = openpyxl.load_workbook(book, data_only=True)
    for ws in wb:
        rows = list(ws.iter_rows(values_only=True))
        h = next((i for i, r in enumerate(rows) if any('colony' in sp(c).lower() for c in r)), None)
        if h is None: continue
        head = [sp(c).lower() for c in rows[h]]
        ix = lambda *keys: next((j for j, c in enumerate(head) if any(k in c for k in keys)), None)
        c_col, c_typ, c_blk, c_no, c_st, c_pool, c_sno = ix('colony'), ix('type'), ix('block'), ix('qtr. no', 'qtr no', 'quarter no'), ix('status'), ix('pool'), ix('s.no')
        colony = ''
        for r in rows[h + 1:]:
            if sp(r[c_col]): colony = COLONY.get(sp(r[c_col]).lower(), sp(r[c_col]))
            qtype, no = sp(r[c_typ]).upper(), sp(r[c_no])
            if not qtype or not no: continue
            if qtype not in ('I', 'II', 'III', 'IV', 'IV-S', 'V', 'VI', 'VII'):
                print(f'  skipped row with unknown type {qtype!r}: {colony} {no}'); continue
            num = number(colony, r[c_blk] if c_blk is not None else None, no)
            k = (colony.lower(), norm(num))
            if k in taken:
                skipped.append((qtype, colony, num, os.path.basename(book), taken[k])); continue
            st, note = status(sp(r[c_st]))
            pool_raw = sp(r[c_pool]) if c_pool is not None else ''
            pool = POOLS.get(pool_raw.lower())
            notes = [note] if note else []
            if pool_raw and not pool: notes.append(pool_raw)   # a remark such as "In Pool balancing", not a pool name
            blk = sp(r[c_blk]) if c_blk is not None else ''
            rows_by_type.setdefault(qtype, []).append(dict(
                sno=r[c_sno] if c_sno is not None else None, colony=colony, block=blk or None, number=num, status=st, pool=pool, remarks='; '.join(notes) or None))
            taken[k] = f'Type {qtype} {num}'
            added[(colony, qtype, st)] += 1

for t, rows in rows_by_type.items():
    json.dump(rows, open(os.path.join(data_dir, f'quarters-type{t}.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
by = collections.defaultdict(lambda: collections.Counter())
for (colony, t, st), n in added.items(): by[(colony, t)][st] += n
for (colony, t), c in sorted(by.items()): print(f'added  {colony:38} Type {t:3} {sum(c.values()):3}  {dict(c)}')
print('total added:', sum(added.values()), '| not added (already exist):', len(skipped))
with open(os.path.join(data_dir, 'quarters-extra-duplicates-report.csv'), 'w', newline='', encoding='utf-8-sig') as fh:
    w = csv.writer(fh); w.writerow(['Type in sheet', 'Colony', 'Quarter no.', 'Workbook', 'NOT ADDED because it already exists as'])
    w.writerows(skipped)
for s in skipped: print('  skipped', s)
