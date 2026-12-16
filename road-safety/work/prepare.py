import pandas as pd,numpy as np,datetime as dt,json,collections,math
D=pd.read_csv('work/data.zip'); d=D[['Vehicle_ID','Frame_ID','Global_Time','Local_X','Local_Y','v_Length','v_Width','v_Class','Lane_ID']].to_numpy();d[:,3:7]*=.3048;d[:,4]-=d[:,5]*.5
byid={};byframe={};
for k,g in D.groupby('Vehicle_ID'):
 a=d[g.index];byid[k]=a
for k,g in D.groupby('Frame_ID'):byframe[k]=d[g.index]
N=91;result=[];used=set()
def segment(k,f):
 a=byid[k];b=a[(a[:,1]>=f-50)&(a[:,1]<=f+40)];return b if len(b)==N and np.all(np.diff(b[:,1])==1) and np.all(np.diff(b[:,2])==100) else None
def obj(a):return [int(a[0,0]),round(a[0,5],2),round(a[0,6],2),int(a[0,7])]
def dist(a,b):return np.sqrt(np.maximum(np.abs(a[:,4]-b[:,4])-(a[0,5]+b[0,5])/2,0)**2+np.maximum(np.abs(a[:,3]-b[:,3])-(a[0,6]+b[0,6])/2,0)**2)
for lane in (6,7,5,4,3,2):
 for k,r in byid.items():
  if k in used:continue
  for i in np.where((r[:-1,8]==lane)&(r[1:,8]==(5 if lane==7 else lane-1)))[0]:
   f=int(r[i+1,1]);a=segment(k,f)
   if a is None or np.mean(a[38:50,8]==lane)<.75 or np.mean(a[50:65,8]==a[50,8])<.75 or a[30,3]-a[65,3]<.6:continue
   near=byframe[f];near=near[(near[:,8]==a[50,8]) & (near[:,0]!=k) & (abs(near[:,4]-a[50,4])<32)]
   if not len(near):continue
   near=near[np.argsort(abs(near[:,4]-a[50,4]))];b=None
   for rr in near:
    if rr[0] in used:continue
    bb=segment(rr[0],f)
    if bb is None or np.mean(bb[30:65,8]==a[50,8])<.85:continue
    b=bb;break
   if b is None:continue
   if np.min(dist(a,b))<.05 or a[50,2]!=b[50,2]:continue
   used.update([k,int(b[0,0])]);src=lane in (6,7) and 7 in r[:i,8];kind='匝道合流' if src else '辅助道并入' if lane==6 else '主线并道'
   t=dict(id='M'+str(k).zfill(4),ts=int(a[0,2]),fr=int(a[0,1]),kind=kind,a=obj(a),b=obj(b),p=np.stack([a[:,4],a[:,3],b[:,4],b[:,3],a[:,8],b[:,8]],axis=1).round(3).tolist());result.append(t);break
print(len(result),collections.Counter(x['kind'] for x in result));print(result[0]['a'],result[0]['p'][40]);json.dump(result,open('work/events.json','w'),separators=(',',':'),ensure_ascii=False)


idx=D.groupby('Frame_ID').indices;E=json.load(open('work/events.json',encoding='utf8'))
for e in E:
 bg={};a,b=e['a'][0],e['b'][0];
 for i in range(0,91,5):
  x,y,x2,y2,_,_=e['p'][i];v=d[idx[e['fr']+i]];v=v[(v[:,0]!=a)&(v[:,0]!=b)&(v[:,4]>min(x,x2)-22)&(v[:,4]<max(x,x2)+48)&(abs(v[:,3]-y2)<8.5)];
  for k,_,_,yy,xx,l,w,c,_ in v:
   m=bg.setdefault(int(k),[round(l,2),round(w,2),int(c),i,[]]);m[4].append([round(xx,2),round(yy,2)])
 e['bg']=[m for m in bg.values() if len(m[4])>=2]
json.dump(E,open('work/data.json','w',encoding='utf8'),ensure_ascii=False,separators=(',',':'));print(len(E),len(E[0]['bg']))
