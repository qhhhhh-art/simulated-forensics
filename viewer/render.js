import {ShaderMaterial,DoubleSide,DataTexture,LinearFilter,LinearMipmapLinearFilter,Vector2} from 'three';
export const texture={value:null}, layers={value:new Vector2(1,1)}, distanceScale={value:1};
export function setShade(raw){
 const map=new DataTexture(new Uint8Array(raw),2048,2048);
 map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;map.generateMipmaps=true;map.needsUpdate=true;
 texture.value=map;
}
const classes={water:0,land:1,park:2,hill:3,road:4,building:5,landmark:6,grove:7,shore:8,waves:9,passage:10,boat:11};
export const flowMode={value:0},focus={value:new Vector2()},cutaway={value:null},trafficView={value:0};
const vs=`
 varying vec3 xyz;
 varying vec3 base;
 varying float dep;
 void main(){
   xyz=position;
   base=color.rgb;
   vec4 v=modelViewMatrix*vec4(position,1.);
   dep=-v.z-12000.;
   gl_Position=projectionMatrix*v;
 }
`;
const fs=`
 varying vec3 xyz;
 varying vec3 base;
 varying float dep;
 uniform sampler2D shade;
 uniform float scale;
 uniform vec2 layers;
 uniform float flowMode;
 uniform float trafficView;
 uniform vec2 focus;
 uniform sampler2D cutaway;
 float hash2(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
 float noise2(vec2 p){vec2 a=floor(p);vec2 u=fract(p);u=u*u*(3.-2.*u);
  return mix(mix(hash2(a),hash2(a+vec2(1.,0.)),u.x),mix(hash2(a+vec2(0.,1.)),hash2(a+1.),u.x),u.y);}
 void main(){
   vec3 dx=dFdx(xyz),dy=dFdy(xyz);
   vec3 normal=normalize(cross(dx,dy));
   float sun=max(0.,dot(normal,normalize(vec3(-.76,1.,.48))));
   float top=abs(normal.y);
   vec3 c=base;
   if(trafficView>0.){
     #if KIND==5 || KIND==7 || KIND==6
      if(flowMode==1. && distance(xyz.xz,focus)<max(28.,scale*140.) && xyz.y>2.)discard;
     #endif
     #if KIND==0 || KIND==1 || KIND==2 || KIND==4 || KIND==8 || KIND==9 || KIND==7
       if((flowMode==2.||flowMode==1.) && texture2D(cutaway,(xyz.xz+vec2(4200.,6700.))/12000.).r>.5) discard;
     #endif
   }
   vec2 uv=(xyz.xz+vec2(3060.,4340.))/7168.;
   #if KIND==0
     float rim=texture2D(shade,uv).g;
     float silk=noise2(xyz.xz*vec2(.006,.02)+noise2(xyz.xz*.0012)*3.);
     float depth=noise2(xyz.xz*.0017);
     c=mix(vec3(.057,.297,.306),vec3(.285,.626,.548),.19+.49*depth+silk*.13);
     c=mix(c,vec3(.56,.822,.69),min(1.,rim*1.45));
     float wave=noise2(xyz.xz*vec2(.041,.45)+silk);
     c+=smoothstep(.77,1.,wave)*.041;
   #elif KIND==1 || KIND==2 || KIND==4
     vec4 a=texture2D(shade,uv);
     #if KIND==1
      c=vec3(.665,.737,.601);
     #elif KIND==2
      c=vec3(.221,.477,.307);
     #else
      c=base.r>base.g?vec3(.93,.505,.145):vec3(.176,.297,.27);
     #endif
     c*=1.-vec3(.57,.47,.42)*mix(a.a,.64*a.r+.36*a.b,layers.y)*layers.x;
   #elif KIND==3
     c=mix(vec3(.051,.207,.157),vec3(.298,.555,.446),.17+sun*.66+noise2(xyz.xz*.017)*.17);
     c=mix(c,vec3(.78,.866,.794),.16+.69*smoothstep(1150.,4200.,xyz.z));
   #elif KIND==5 || KIND==6
     float z=max(xyz.y,0.);
     c=mix(base,vec3(.103,.32,.307),.08);
     #if KIND==5
       if(top>.85) c=mix(c,vec3(.96,.932,.742),.48);
       else c=mix(c,vec3(.25,.535,.501),smoothstep(80.,260.,z)*.34);
     #else
       c=mix(c,base,.83);
     #endif
     c*=vec3(.575,.658,.67)+vec3(.54,.465,.365)*sun+.088*top;
     c*=.71+.29*smoothstep(0.,65.,z);
     c+=vec3(.007,.035,.044)*(1.-sun)*(1.-top);
     #if KIND==5
       if(top<.12 && scale<2.6 && z>6.){
        float a=fwidth(xyz.y)*.25;
        float stripe=smoothstep(.10-a,.16+a,abs(fract(z*.25)-.5));
        c*=1.-(1.-stripe)*.14*(1.-smoothstep(.15,1.35,scale));
       }
     #endif
   #elif KIND==7
     c*=.72+sun*.68;
   #elif KIND==8
     c=vec3(.97,.923,.7);
   #elif KIND==9
     c=vec3(.394,.698,.584);
   #elif KIND==11
     c*=.84+.36*sun;
   #endif
   float haze=smoothstep(.04,1.3,dep/max(600.,scale*830.));
   float edge=smoothstep(0.,390.,max(max(-2150.-xyz.x,xyz.x-3170.),max(-xyz.z-2910.,xyz.z-5100.)));
   vec3 fog=vec3(.790,.885,.82);
   if(trafficView>0.){
     edge=0.;
     #if KIND==4
      c=mix(c,vec3(.195,.314,.283),.72);
     #endif
     #if KIND==5 || KIND==6 || KIND==7
      c=mix(c,fog,flowMode==3.?.58:.12);
     #endif
   }
   c=mix(c,fog,clamp(.43*haze+edge*.94,0.,1.));
   gl_FragColor=vec4(c,1.);
   #include <colorspace_fragment>
 }
`;
const cache=new Map();
export function material(layer){
 if(!cache.has(layer))cache.set(layer,new ShaderMaterial({defines:{KIND:classes[layer]},uniforms:{shade:texture,layers,scale:distanceScale,flowMode,focus,cutaway,trafficView},vertexShader:vs,fragmentShader:fs,side:DoubleSide,vertexColors:true}));
 return cache.get(layer);
}
