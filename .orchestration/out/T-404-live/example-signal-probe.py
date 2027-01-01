# Read only: the server's answers are type-checked against the web app's types.
import json,sys,urllib.request,pathlib
B,tok,name=sys.argv[1],pathlib.Path(sys.argv[2]).read_text().strip(),sys.argv[3]
def get(p):
    with urllib.request.urlopen(urllib.request.Request(B+p,headers={'Authorization':'Bearer '+tok}),timeout=10) as x: return json.loads(x.read())
out=["import type * as T from '/Users/sunny/atlas/apps/web/src/api/types';","import type * as C from '/Users/sunny/atlas/apps/web/src/api/content';"];n=0
def chk(p,t):
    global n; d=get('/content'+p); n+=1; out.append(f"export const v{n}: {t} = {json.dumps(d)};"); print('ok',p.split('?')[0][:22],len(d['items']) if 'items' in d else ''); return d
P=lambda t:f'T.Page<C.{t}>'
chk('/voice','C.Voice');chk('/samples?limit=100','C.Samples');chk('/inbox','{items:C.InboxItem[];next_cursor?:string|null}')
for i in chk('/ideas?limit=100',P('Idea'))['items']: chk('/ideas/'+i['id'],'C.Idea')
for d in chk('/drafts?limit=100',P('DraftSummary'))['items']:
    x=chk('/drafts/'+d['id'],'C.Draft'); chk(f"/drafts/{d['id']}/versions/{x['versions'][-1]['number']}",'{number:number;blocks:{text:string;alt_text:string|null}[]}')
chk('/publications?limit=100',P('Publication'));chk('/calendar?from=2026-12-20&to=2027-01-31','C.Calendar');chk('/analytics','C.Analytics');chk('/experiments?limit=100',P('Experiment'))
pathlib.Path(name).write_text('\n'.join(out))
