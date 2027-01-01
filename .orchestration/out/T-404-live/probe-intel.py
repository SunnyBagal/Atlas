# Read only: real answers are type-checked against src/api/intel.ts. Usage: probe-intel.py <api> <token file> <out.ts>
import json,sys,urllib.request,pathlib
B,tok,name=sys.argv[1],pathlib.Path(sys.argv[2]).read_text().strip(),sys.argv[3]
def get(p):
    with urllib.request.urlopen(urllib.request.Request(B+'/intel'+p,headers={'Authorization':'Bearer '+tok}),timeout=20) as x: return json.loads(x.read())
out=["import type * as T from '/Users/sunny/atlas/apps/web/src/api/types';","import type * as I from '/Users/sunny/atlas/apps/web/src/api/intel';"];n=0;count={}
def chk(p,t):
    global n; d=get(p); n+=1; out.append(f"export const v{n}: {t} = {json.dumps(d)};"); k=p.split('?')[0].split('/')[-1]; k=k if len(k)<30 else 'one'; count[k]=count.get(k,0)+len(d.get('items',[1])); return d
P=lambda t:f'T.Page<I.{t}>'
for d in chk('/decisions?limit=100',P('Decision'))['items']:
    i=d['id']; q=f'?decision_id={i}'
    chk(f'/decisions/{i}','I.Decision'); chk(f'/decisions/{i}/history','{items:I.HistoryItem[]}'); chk(f'/decisions/{i}/matrix','I.Matrix'); chk(f'/decisions/{i}/memos',P('Memo')); chk(f'/decisions/{i}/suggestions',P('Suggestion'))
    for r,t in [('alternatives',P('Alternative')),('snapshots',P('Snapshot')),('evidence',P('Evidence')),('feedback','I.FeedbackList'),('origins','I.Origins'),('clusters','I.Clusters'),('trials',P('Trial')),('changes',P('Change'))]: chk('/'+r+q,t)
chk('/inbox','{items:I.InboxItem[]}')
pathlib.Path(name).write_text('\n'.join(out)); print(n,'answers',count)
