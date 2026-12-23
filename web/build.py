import os, re
H = os.path.dirname(os.path.abspath(__file__))
html=open(os.path.join(H,'app.html')).read()
core=open(os.path.join(H,'core.js')).read()
core=core[:core.index("if (typeof module !== 'undefined')")]
html=html.replace('/*__DB__*/',open(os.path.join(H,'db.js')).read()).replace('/*__CORE__*/',core).replace('/*__HEALTH__*/',open(os.path.join(H,'health.js')).read()).replace('/*__TRUCK3D__*/',open(os.path.join(H,'truck3d.js')).read()).replace('/*__APP__*/',open(os.path.join(H,'app.js')).read())
html=html.replace('/*__THREE__*/',open(os.path.join(H,'vendor','three-lite.js')).read(),1)
open(os.path.join(H,'..','index.html'),'w').write(html)
print('index.html',len(html),'bytes')
