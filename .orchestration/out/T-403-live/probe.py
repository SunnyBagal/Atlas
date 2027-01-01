# Read only: real answers are type-checked against src/api/research.ts.
import json,sys,urllib.request,pathlib
B='http://127.0.0.1:8403/api/research';tok=pathlib.Path(sys.argv[1]).read_text().strip();name=sys.argv[2]
def get(p):
    with urllib.request.urlopen(urllib.request.Request(B+p,headers={'Authorization':'Bearer '+tok}),timeout=20) as x: return json.loads(x.read())
out=["import type * as T from '/Users/sunny/atlas/apps/web/src/api/types';","import type * as I from '/Users/sunny/atlas/apps/web/src/api/research';"];n=0;count={}
def chk(p,t):
    global n; d=get(p); n+=1; out.append(f"export const v{n}: {t} = {json.dumps(d)};"); count[t]=count.get(t,0)+len(d.get('items',[1])); return d
P=lambda t:f'T.Page<I.{t}>'
ps=chk('/papers?limit=1000',P('Paper'))['items']
for p in [p for p in ps if 'list paper' not in p['title']]:
    i=p['id']; chk(f'/papers/{i}','I.Paper'); chk(f'/papers/{i}/passages?limit=20',P('Passage')); chk(f'/papers/{i}/suggestions',P('Suggestion'))
rs=chk('/reviews',P('Review'))['items']
for r in rs: chk('/reviews/'+r['id'],'I.Review')
chk('/compare?review_ids='+','.join(r['id'] for r in rs[:6]),'I.Comparison')
for e in chk('/experiments',P('Experiment'))['items']: chk('/experiments/'+e['id'],'I.Experiment')
for s in chk('/searches',P('Search'))['items']: chk('/searches/'+s['id'],'I.Search')
for r,t in [('sources','T.Page<I.Source>'),('topics','I.Topics'),('collections',P('Collection')),('annotations',P('Annotation')),('notes',P('Note'))]: chk('/'+r,t)
pathlib.Path(name).write_text('\n'.join(out)); print(n,'answers',count)
