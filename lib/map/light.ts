// Light shared by everything we draw: soft sun shadows, ambient occlusion, rim light and fog.
const l = Math.hypot(-0.42, -0.55, 0.74);
/** Direction towards the sun: south-west, about 47 degrees up. x east, y north, z up. */
export const SUN = [-0.42 / l, -0.55 / l, 0.74 / l] as const;
export const TALL = 520; // metres: nothing in Chicago is taller

export const LIGHT = `
const vec3 SUN=vec3(${SUN.map((v) => v.toFixed(5)).join(",")});
#ifdef RAW_DEPTH
#define SHADE highp sampler2D
float clear(SHADE t, vec3 q){ return q.z<=textureLod(t,q.xy,0.).r?1.:0.; }
#else
#define SHADE highp sampler2DShadow
float clear(SHADE t, vec3 q){ return texture(t,q); }
#endif
uniform SHADE u_shade; uniform SHADE u_shade_cars; uniform sampler2D u_tall; uniform highp sampler2DArray u_tex;
uniform mat4 u_sun; uniform vec4 u_area; uniform vec3 u_eye; uniform float u_far; uniform float u_time; uniform float u_fx;
// u_area: centre x, centre y, half size in metres, size of one shadow texel in metres.
float inside(vec2 p){ vec2 d=abs(p-u_area.xy)/u_area.z; return 1.-smoothstep(.82,.98,max(d.x,d.y)); }
const vec2 DISC[8]=vec2[8](vec2(-.33,-.94),vec2(.55,-.72),vec2(-.87,-.18),vec2(.16,-.21),vec2(.94,.05),vec2(-.35,.42),vec2(.43,.65),vec2(-.42,.9));
/** 1 in sunlight, 0 in shadow, with a soft edge. The same eight samples everywhere, so there is no grain. */
float sunlit(vec3 p, vec3 n){
  if(u_fx<.5) return 1.;
  float edge=inside(p.xy); if(edge<=0.) return 1.;
  vec3 q=(u_sun*vec4(p+n*(u_area.w*1.3+.25),1.)).xyz*.5+.5; q.z-=.0006;
  float r=max(1.5,1.1/u_area.w)/2048., s=0.;
  for(int i=0;i<8;i++) s+=clear(u_shade,vec3(q.xy+DISC[i]*r,q.z));
  float c=0.; for(int i=0;i<8;i+=2) c+=clear(u_shade_cars,vec3(q.xy+DISC[i]*r*.7,q.z));
  return 1.-edge*(1.-min(s/8.,c/4.));
}
float tall(vec2 p, float lod){ float h=textureLod(u_tall,(p-u_area.xy)/u_area.z*.5+.5,lod).r; return h*h*${TALL}.; }
/** How much open sky a point sees, judged from how high its surroundings rise above it. */
float open(vec3 p, vec3 n){
  if(u_fx<.5) return 1.;
  float edge=inside(p.xy), px=u_area.z/512., dark=0.; if(edge<=0.) return 1.;
  for(int ring=0;ring<2;ring++){
    float r=max(ring==0?5.:18.,px*(ring==0?1.4:3.5)), lod=log2(max(1.,r/px*.7));
    vec2 c=p.xy+n.xy*r*1.7; // walls look outwards, away from their own roof
    for(int i=0;i<4;i++){ float a=float(i)*1.5708+.4+float(ring)*.785;
      dark+=clamp((tall(c+vec2(cos(a),sin(a))*r*.9,lod)-p.z-.5)/(r*1.6),0.,1.); }
  }
  return 1.-edge*dark/8.*(n.z>.5?.7:.5);
}
float rim(vec3 n, vec3 v){ float f=1.-clamp(dot(n,v),0.,1.); f*=f; return f*f; }
/** Fog lying low over the city, thinning with height, drifting slowly, brighter towards the sun. Returns colour and amount. */
vec4 haze(vec3 p){
  if(u_fx<.5) return vec4(0.);
  vec3 ray=p-u_eye; float d=length(ray); ray/=d;
  float far=max(0.,d/u_far-.75), H=max(70.,u_far*.05);
  float layer=exp(-max(0.,p.z)/H);
  float drift=texture(u_tex,vec3(p.xy/max(3800.,u_far*1.3)+vec2(u_time*.0022,u_time*.0009),2.)).a;
  float t=far*(.24+.3*layer)*(.55+.9*drift);
  float beam=.5;
  if(u_fx>1.5){ // light shafts: is the air on the way to this point in the sun?
    vec3 q=p-ray*min(d,260.)/6.*.5; beam=0.;
    for(int i=0;i<6;i++){ beam+=mix(1.,clear(u_shade,(u_sun*vec4(q,1.)).xyz*.5+.5),inside(q.xy)); q-=ray*min(d,260.)/6.; }
    beam/=6.; t+=.05*layer*drift*2.;
  }
  float glow=pow(max(0.,dot(ray,normalize(vec3(SUN.xy,-.1)))),4.);
  return vec4(mix(vec3(.8,.86,.89),vec3(1.,.95,.86),glow*.8)*(.93+.12*beam),1.-exp(-t));
}
vec3 fogged(vec3 c, vec3 p){ vec4 f=haze(p); return mix(c,f.rgb,f.a); }
`;
