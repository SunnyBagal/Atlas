import json
from atlas.main import app
s=app.openapi(); c=s['components']['schemas']; seen=[]
def t(x):
    if '$ref' in x: n=x['$ref'].split('/')[-1]; seen.append(n); return n
    for k in('anyOf','oneOf'):
        if k in x: return '|'.join(t(y) for y in x[k])
    if 'enum' in x: return '/'.join(map(str,x['enum']))
    if 'const' in x: return repr(x['const'])
    if x.get('type')=='array': return t(x.get('items',{}))+'[]'
    return x.get('format') or x.get('type','any')
for p,ms in s['paths'].items():
    if '/architect' not in p: continue
    for m,o in ms.items():
        q=[a['name']+('!' if a.get('required') else '')+':'+t(a['schema']) for a in o.get('parameters',[]) if a['in']!='path']
        b=o.get('requestBody',{}).get('content',{}).get('application/json',{}).get('schema')
        r={k:[t(v.get('schema',{})) for v in z.get('content',{}).values()] for k,z in o['responses'].items() if k[0]=='2'}
        print(m.upper(),p.split('/architect')[1],q,t(b) if b else '',r)
done=set()
while seen:
    n=seen.pop(0)
    if n in done: continue
    done.add(n); d=c[n]
    if 'properties' in d: print(f"{n}: "+', '.join(k+('' if k in d.get('required',[]) else '?')+':'+t(v) for k,v in d['properties'].items()))
    else: print(n,t(d))
