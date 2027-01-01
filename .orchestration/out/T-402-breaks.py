import tempfile,os,shutil,subprocess,sys
S=os.path.join(tempfile.mkdtemp(),"brk")
R="atlas/agents/radar/"
B=[("people with equal words merged","origins.py","if same_post else None","if same_post else next(iter([g.origin for g in groups.values() if r.text_key in g.texts]), None)","rules"),
("two authors on one page merged","origins.py","if not groups[o].other_person(r)","if True","rules"),
("failed check used as page","matrix.py","good = [s for s in found if s.ok and s.scope == scope]","good = [s for s in found if s.scope == scope]","rules"),
("failed check makes a column","matrix.py","{s.scope for s in found if s.ok}","{s.scope for s in found}","rules"),
("contradiction on any day","matrix.py","[s for s in good if s.observed_on == good[0].observed_on]","good","rules"),
("yearly price not divided","matrix.py",'p.amount / 12 if p.period == "year" else p.amount',"p.amount","rules"),
("currency ignored","matrix.py","if a.currency != b.currency:","if False:","rules"),
("zero saving pays back","rules.py",'"never" if high <= 0','"never" if high < 0',"rules"),
("silence accepted as absence","rules.py",'return bool(ABSENT.search(PRAISE.sub(" ", quote)))',"return True","rules"),
("private evidence reaches chat","context.py","where decision_id=:d and not private order by observed_on","where decision_id=:d order by observed_on","api:test_private"),
("import not idempotent","feedback.py","    if not old:\n        await _save_import","    if True:\n        await _save_import","api:test_import"),
("text stored unmasked","feedback.py",'                "text": text,\n                "author_ref": author,','                "text": i.text,\n                "author_ref": author,',"api:test_names_are_masked"),
("snapshot key without the day","alternatives.py",'digest(encode(data | {"amount": amount}))','digest(encode(data | {"amount": amount, "observed_on": 0}))',"api:test_unchanged"),
("demand claim not checked","memos.py","if found and not body.confirm_unsupported:","if False:","api:test_memo_without"),
]
def run(x):
    i,(name,f,a,b,t)=x
    root=f"{S}/{i}"; d=root+"/apps/api/src"; os.makedirs(root+"/apps/api")
    for n in os.listdir("../.."):
        if n not in ("apps",".git"): os.symlink(os.path.abspath("../../"+n),f"{root}/{n}")
    shutil.copytree("src",d,ignore=shutil.ignore_patterns("__pycache__"))
    p=f"{d}/{R}{f}"; s=open(p).read(); assert s.count(a)==1,(name,s.count(a))
    open(p,"w").write(s.replace(a,b))
    cmd=[sys.executable,"-m","pytest","-q","-x","--tb=line","-p","no:cacheprovider"]+(["tests/test_radar_rules.py"] if t=="rules" else ["tests/test_radar.py","-k",t[4:]])
    o=subprocess.run(cmd,env=os.environ|{"PYTHONPATH":d},capture_output=True,text=True)
    return ("caught" if o.returncode==1 and "failed" in o.stdout else "MISSED"),name," ".join(l for l in o.stdout.splitlines() if l.startswith(("FAILED","ERROR")))[:150]+" "+o.stdout.strip().splitlines()[-1][:60]
from concurrent.futures import ThreadPoolExecutor
L=list(enumerate(B)); rules=[x for x in L if x[1][4]=="rules"]; api=[x for x in L if x[1][4]!="rules"]
which=rules if sys.argv[1]=="rules" else api
with ThreadPoolExecutor(3 if which is rules else 1) as ex:
    for r in ex.map(run,which): print(*r,sep=" | ")
