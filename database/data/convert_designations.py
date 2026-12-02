"""Convert the designation master workbook (Designation.xlsx) into designations.json.
usage: python3 -I convert_designations.py <out_dir> <Designation.xlsx>
One row per (department, designation, grade pay): safety (S / NS) and the pay level taken from the 7th PC pay matrix."""
import json, re, sys, collections, openpyxl
out, src = sys.argv[1], sys.argv[2]
sp = lambda v: re.sub(r'\s+', ' ', str(v)).strip() if v is not None else ''
# start of the pay matrix range -> pay level (7th CPC)
LEVEL = {18000: 1, 19900: 2, 21700: 3, 25500: 4, 29200: 5, 35400: 6, 44900: 7, 47600: 8, 53100: 9, 56100: 10, 67700: 11, 78800: 12, 123100: 13, 131100: 14, 144200: 15, 182200: 16, 205400: 17, 225000: 18}
wb = openpyxl.load_workbook(src, read_only=True)
seen = {}; problems = []; safety = collections.defaultdict(set)
for ws in wb:
    for r in ws.iter_rows(values_only=True):
        if not r[0] or not sp(r[0]).upper().startswith('DELHI'): continue
        dept, des, sn = sp(r[1]), sp(r[4]), sp(r[5]).upper()
        try: gp = int(r[8]); start = int(sp(r[9]).replace(' ', '').split('-')[0])
        except (TypeError, ValueError): problems.append(('bad grade pay / matrix', dept, des, r[8], r[9])); continue
        if sn not in ('S', 'NS') or start not in LEVEL: problems.append(('bad S/NS or matrix', dept, des, sn, start)); continue
        safety[(dept, des)].add(sn)
        seen.setdefault((dept, des, gp, LEVEL[start]), dict(department=dept, designation=des, safety=sn, grade_pay=gp, pay_level=f'Level-{LEVEL[start]}'))
rows = sorted(seen.values(), key=lambda x: (x['department'], x['designation'], x['grade_pay']))
for k, v in safety.items():
    if len(v) > 1: problems.append(('both S and NS', *k))
json.dump(rows, open(f'{out}/designations.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(f'{len(rows)} rows, {len({r["department"] for r in rows})} departments, {len({(r["department"], r["designation"]) for r in rows})} department+designation pairs; problems: {problems}')
