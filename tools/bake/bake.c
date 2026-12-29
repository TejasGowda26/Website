// bake.c — works out the light in the room once, with ray tracing, so visitors' devices don't have to.
// Reads room.bin (triangles written by export.py) and writes raw float pictures that pack.py
// turns into assets/light-*.webp. Build: gcc -O3 -march=native -ffast-math -fopenmp bake.c -o bake -lm
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdint.h>
#include <omp.h>
typedef struct { float x, y, z; } V;
static inline V v(float x, float y, float z) { V r = {x, y, z}; return r; }
static inline V add(V a, V b) { return v(a.x+b.x, a.y+b.y, a.z+b.z); }
static inline V sub(V a, V b) { return v(a.x-b.x, a.y-b.y, a.z-b.z); }
static inline V mul(V a, float s) { return v(a.x*s, a.y*s, a.z*s); }
static inline V had(V a, V b) { return v(a.x*b.x, a.y*b.y, a.z*b.z); }
static inline float dot(V a, V b) { return a.x*b.x + a.y*b.y + a.z*b.z; }
static inline V cross(V a, V b) { return v(a.y*b.z-a.z*b.y, a.z*b.x-a.x*b.z, a.x*b.y-a.y*b.x); }
static inline V norm(V a) { return mul(a, 1.f/sqrtf(dot(a,a)+1e-20f)); }
static inline float lum(V a) { return .3f*a.x+.6f*a.y+.1f*a.z; }
typedef uint64_t R;
static inline float rnd(R *s) { *s ^= *s << 13; *s ^= *s >> 7; *s ^= *s << 17; return (float)((*s >> 40) * (1.0/16777216.0)); }

// ---- triangles and the search tree ----
typedef struct { V a, e1, e2, n; V alb, emi; int two; } Tri;      // two: thin sheet, seen from both sides
typedef struct { float lo[3], hi[3]; int left, n; } Node;
static Tri *T; static int nT; static Node *N; static int nN; static int *idx; static V *cen;
static float ax(V p, int k) { return k==0?p.x:k==1?p.y:p.z; }
static int sortAx; 
static int cmp(const void *p, const void *q) { float a=ax(cen[*(int*)p],sortAx), b=ax(cen[*(int*)q],sortAx); return a<b?-1:a>b; }
static void bounds(Node *nd, int s, int n) {
  for (int k=0;k<3;k++) { nd->lo[k]=1e9; nd->hi[k]=-1e9; }
  for (int i=s;i<s+n;i++) { Tri *t=&T[idx[i]]; V p[3]={t->a, add(t->a,t->e1), add(t->a,t->e2)};
    for (int j=0;j<3;j++) for (int k=0;k<3;k++) { float c=ax(p[j],k); if(c<nd->lo[k])nd->lo[k]=c; if(c>nd->hi[k])nd->hi[k]=c; } }
}
static float area(Node *n) { float a=n->hi[0]-n->lo[0], b=n->hi[1]-n->lo[1], c=n->hi[2]-n->lo[2]; return a*b+b*c+c*a; }
static void build(int id, int s, int n) {
  bounds(&N[id], s, n);
  if (n<=4) { N[id].left=s; N[id].n=n; return; }
  float best=1e30; int bk=0, bi=n/2;
  int *tmp=malloc(n*sizeof(int)); float *ra=malloc(n*sizeof(float));
  for (int k=0;k<3;k++) { sortAx=k; qsort(idx+s,n,sizeof(int),cmp);
    float lo[3]={1e9,1e9,1e9},hi[3]={-1e9,-1e9,-1e9};
    #define GROW(i) { Tri*t=&T[idx[i]]; V p[3]={t->a,add(t->a,t->e1),add(t->a,t->e2)}; for(int j=0;j<3;j++)for(int q=0;q<3;q++){float c=ax(p[j],q);if(c<lo[q])lo[q]=c;if(c>hi[q])hi[q]=c;} }
    #define AR ((hi[0]-lo[0])*(hi[1]-lo[1])+(hi[1]-lo[1])*(hi[2]-lo[2])+(hi[2]-lo[2])*(hi[0]-lo[0]))
    for (int i=n-1;i>0;i--) { GROW(s+i); ra[i]=AR; }
    for (int q=0;q<3;q++){lo[q]=1e9;hi[q]=-1e9;}
    for (int i=1;i<n;i++) { GROW(s+i-1); float c=AR*i+ra[i]*(n-i); if(c<best){best=c;bk=k;bi=i;} } }
  free(tmp); free(ra);
  sortAx=bk; qsort(idx+s,n,sizeof(int),cmp);
  int l=nN; nN+=2; N[id].left=l; N[id].n=0; build(l,s,bi); build(l+1,s+bi,n-bi);
}
static inline int slab(const Node *n, const float *o, const float *inv, float tmax, float *tn) {
  float a=0,b=tmax; for (int k=0;k<3;k++) { float t0=(n->lo[k]-o[k])*inv[k], t1=(n->hi[k]-o[k])*inv[k]; float mn=fminf(t0,t1), mx=fmaxf(t0,t1); a=fmaxf(a,mn); b=fminf(b,mx); }
  *tn=a; return a<=b*1.00001f;
}
// nearest hit (any=0) or just "is something in the way" (any=1). Add 2 to also see glowing shapes.
static int trace(V o, V d, float tmax, int any, float *tHit) {
  float O[3]={o.x,o.y,o.z}, I[3]={1/(fabsf(d.x)<1e-9f?1e-9f:d.x),1/(fabsf(d.y)<1e-9f?1e-9f:d.y),1/(fabsf(d.z)<1e-9f?1e-9f:d.z)};
  int st[96], sp=0, hit=-1; st[sp++]=0; float tn;
  while (sp) { Node *n=&N[st[--sp]]; if(!slab(n,O,I,tmax,&tn)) continue;
    if (n->n) { for (int i=n->left;i<n->left+n->n;i++) { Tri *t=&T[idx[i]];
        V p=cross(d,t->e2); float det=dot(t->e1,p); if (fabsf(det)<1e-12f) continue; float id=1/det; V s=sub(o,t->a);
        float u=dot(s,p)*id; if(u<0||u>1) continue; V q=cross(s,t->e1); float w=dot(d,q)*id; if(w<0||u+w>1) continue;
        float tt=dot(t->e2,q)*id; if (tt>1e-4f && tt<tmax && ((any&2) || t->emi.x+t->emi.y+t->emi.z==0)) { tmax=tt; hit=idx[i]; if (any&1) return hit; } } }
    else { float t0,t1; int a=slab(&N[n->left],O,I,tmax,&t0), b=slab(&N[n->left+1],O,I,tmax,&t1);
      if(a&&b){ if(t0<t1){st[sp++]=n->left+1;st[sp++]=n->left;}else{st[sp++]=n->left;st[sp++]=n->left+1;} } else if(a)st[sp++]=n->left; else if(b)st[sp++]=n->left+1; } }
  *tHit=tmax; return hit;
}

// ---- the lamps. This is the place to change the lighting of the room. ----
typedef struct { int kind; V p, dir, col; float I, a, b, cosOut, cosIn; } Light;   // kinds: 0 ball, 1 strip along x, 2 glowing rectangle, 3 spot
static Light L[16]; static int nL;
static float lin(int c) { float s=c/255.f; return s<=.04045f? s/12.92f : powf((s+.055f)/1.055f,2.4f); }
static V hex(int h) { return v(lin(h>>16&255), lin(h>>8&255), lin(h&255)); }
static void lamps(void) {
  const float PX=1.3f;
  V aim=v(PX-.1f,1.05f,.7f), soft=v(4.4f,3.f,.96f), sd=norm(sub(aim,soft));
  V key=v(PX+2.9f,3.5f,3.7f), kd=norm(sub(aim,key));
  V sund=norm(v(.62f,-.62f,1)), wc=v(-2.75f,2.05f,-.1f);
  Light l[]={
    {3, key, kd, hex(0xffe6cc), 135.f, .42f, 0, cosf(.80f), cosf(.10f)},                          // studio key light: big and soft
    {2, add(soft,mul(sd,.25f)), sd, hex(0xffe9d2), 7.5f, .45f, .45f, 0, 0},                         // the softbox you can see
    {2, v(-2.75f,2.05f,.03f), v(0,0,1), hex(0xb089ea), 4.6f, 1.0f, 1.0f, 0, 0},                     // purple sky light from the window
    {3, add(wc,mul(sund,-9)), sund, hex(0xd9a6ee), 620.f, .30f, 0, cosf(.40f), cosf(.05f)},          // low beam of dusk light, throws the window's shape
    {1, v(PX,2.66f-.060f,.20f), v(0,-1,0), hex(0xff9d48), 5.2f, 1.68f, 0, 0, 0},                    // LED strip under the top shelf
    {1, v(PX,1.94f-.060f,.20f), v(0,-1,0), hex(0xff9d48), 5.2f, 1.68f, 0, 0, 0},                    // LED strip under the lower shelf
    {0, v(4.95f,1.82f,.75f), v(0,0,0), hex(0xffbd7c), 8.5f, .19f, 0, 0, 0},                          // globe floor lamp
    {3, v(PX-1.4f+.22f+.22f,.86f+.585f,.60f), norm(v(.12f,-1,.16f)), hex(0xffc98c), 3.4f, .03f, 0, cosf(1.0f), cosf(.3f)},  // desk lamp
    {2, v(PX,1.36f,.445f), v(0,0,1), hex(0x6fa8e8), .9f, .85f, .265f, 0, 0},                        // glow of the monitor
    {1, v(-2.75f,3.27f,.22f), v(0,0,0), hex(0xffb060), .55f, 1.4f, 0, 0, 0},                         // fairy lights
  };
  nL=sizeof l/sizeof *l; memcpy(L,l,sizeof l);
}
// light arriving at p from a random point on lamp i (before checking what is in the way)
static V lampAt(const Light *l, V p, R *s, V *dir, float *dist) {
  V q=l->p; float E=l->I;
  if (l->kind==0 || l->kind==3) { V r; do { r=v(2*rnd(s)-1,2*rnd(s)-1,2*rnd(s)-1); } while(dot(r,r)>1); q=add(q,mul(r,l->a)); }
  else if (l->kind==1) q.x+=l->a*(2*rnd(s)-1);
  else { V up=fabsf(l->dir.y)>.9f?v(1,0,0):v(0,1,0), X=norm(cross(up,l->dir)), Y=cross(l->dir,X); q=add(q,add(mul(X,l->a*(2*rnd(s)-1)),mul(Y,l->b*(2*rnd(s)-1)))); }
  V d=sub(q,p); float d2=dot(d,d), D=sqrtf(d2); d=mul(d,1/(D+1e-9f)); *dir=d; *dist=D;
  if (l->kind==2) { float c=-dot(d,l->dir); if(c<=0) return v(0,0,0); E*=c*4*l->a*l->b/(d2+.02f); }
  else { E/=d2+.006f; if (l->kind==3) { float c=-dot(d,norm(l->dir)); float t=(c-l->cosOut)/(l->cosIn-l->cosOut); t=t<0?0:t>1?1:t; E*=t*t*(3-2*t); }
         if (l->kind==1 && l->dir.y<0) { float c=.35f+.65f*fmaxf(0,d.y); E*=c; } }
  return mul(l->col,E);
}
static V directAt(V p, V n, R *s) {                        // pick one lamp, favouring the ones that matter here
  V c[16],d[16]; float D[16],w[16],W=0;
  for (int i=0;i<nL;i++) { c[i]=lampAt(&L[i],p,s,&d[i],&D[i]); float k=dot(n,d[i]); c[i]=mul(c[i],k>0?k:0); w[i]=lum(c[i]); W+=w[i]; }
  if (W<=1e-7f) return v(0,0,0);
  float r=rnd(s)*W; int i=0; while(i<nL-1&&(r-=w[i])>0) i++; if(w[i]<=0) return v(0,0,0);
  float th; if (trace(p,d[i],D[i]-.004f,1,&th)>=0) return v(0,0,0);
  return mul(c[i],W/w[i]);
}
static V miss(V o, V d, int look) {                         // rays that leave through the open front, the top, or the window
  if (d.z<0 && o.z>-.4f) { float t=(-.2f-o.z)/d.z, y=o.y+t*d.y, x=o.x+t*d.x; if (y<3.2f && x<0) { if(!look) return v(0,0,0);
      float h=(y-1.f)/2.1f; h=h<0?0:h>1?1:h; V a=hex(0xf5a090), b=hex(0x8a5fd0); return mul(add(mul(a,1-h),mul(b,h)),2.6f); } }
  float u=.5f+.5f*d.y; V up=hex(0xa593dc), dn=hex(0x8a5a3a);
  return mul(add(mul(up,u),mul(dn,1-u)), look?.30f:.46f);
}
static V cosDir(V n, R *s) { float a=6.2831853f*rnd(s), z=2*rnd(s)-1, r=sqrtf(fmaxf(0,1-z*z)); return norm(add(mul(n,1.0002f),v(r*cosf(a),r*sinf(a),z))); }
// light coming back along a ray, following it as it bounces
static V radiance(V o, V d, int depth, R *s, int look, int *inside) {
  V thr=v(1,1,1), out=v(0,0,0);
  for (int b=0;b<depth;b++) { float t; int h=trace(o,d,1e9,look&&b==0?2:0,&t);
    if (h<0) return add(out,had(thr,miss(o,d,look&&b==0)));
    Tri *q=&T[h]; V n=q->n; if (dot(n,d)>0) { if(!q->two){ if(b==0&&inside)*inside=1; return out; } n=mul(n,-1); }
    if (look&&b==0) out=add(out,q->emi);
    V p=add(add(o,mul(d,t)),mul(n,.0015f));
    thr=had(thr,q->alb);
    out=add(out,had(thr,mul(directAt(p,n,s),1/3.14159265f)));
    o=p; d=cosDir(n,s); }
  return out;
}
static void save(const char *f, float *d, size_t n) { FILE *o=fopen(f,"wb"); fwrite(d,4,n,o); fclose(o); }
static R seed(uint64_t i) { i=(i+1)*0x9E3779B97F4A7C15ull; i^=i>>31; i*=0xBF58476D1CE4E5B9ull; i^=i>>29; return i|1; }

int main(int argc, char **argv) {
  int S=argc>1?atoi(argv[1]):64;
  FILE *f=fopen("room.bin","rb"); if(!f) return 1; fseek(f,0,SEEK_END); long sz=ftell(f); rewind(f); nT=sz/(16*4);
  float *raw=malloc(sz); if(fread(raw,1,sz,f)!=(size_t)sz) return 1; fclose(f);
  T=malloc(nT*sizeof(Tri)); cen=malloc(nT*sizeof(V)); idx=malloc(nT*sizeof(int)); N=malloc(2*nT*sizeof(Node)); int k=0;
  for (int i=0;i<nT;i++) { float *r=raw+i*16; Tri t; t.a=v(r[0],r[1],r[2]); t.e1=sub(v(r[3],r[4],r[5]),t.a); t.e2=sub(v(r[6],r[7],r[8]),t.a);
    V n=cross(t.e1,t.e2); if(dot(n,n)<1e-16f) continue; t.n=norm(n); t.alb=v(r[9],r[10],r[11]); t.emi=v(r[12],r[13],r[14]); t.two=r[15]>.5f;
    T[k]=t; cen[k]=add(t.a,mul(add(t.e1,t.e2),1/3.f)); idx[k]=k; k++; }
  nT=k; nN=1; build(0,0,nT); lamps(); fprintf(stderr,"%d triangles, %d samples\n",nT,S);

  // flat pictures of the light on the big surfaces: origin, across, down-the-picture, facing, size in pixels
  struct { const char *n; V o,u,w,nn; int W,H; } P[]={
    {"floor",v(-5,.012f,0),v(10.7f,0,0),v(0,0,10),v(0,1,0),512,480},
    {"back", v(-5,0,.004f),v(10.7f,0,0),v(0,7,0),v(0,0,1),512,336},
    {"left", v(-4.996f,0,0),v(0,0,10),v(0,7,0),v(1,0,0),256,180},
    {"right",v(5.696f,0,0),v(0,0,10),v(0,7,0),v(-1,0,0),256,180},
    {"panel",v(1.3f-1.95f,0,.096f),v(3.9f,0,0),v(0,3.8f,0),v(0,0,1),384,376},
    {"desk", v(1.3f-1.4f,.866f,.245f),v(2.8f,0,0),v(0,0,.95f),v(0,1,0),384,130}};
  for (int i=0;i<6;i++) { int W=P[i].W,H=P[i].H; float *o=calloc(W*H*3,4);
    #pragma omp parallel for schedule(dynamic,2)
    for (int y=0;y<H;y++) for (int x=0;x<W;x++) { R s=seed(((uint64_t)i<<40)+y*W+x); V c=v(0,0,0);
      for (int q=0;q<S;q++) { V p=add(P[i].o,add(mul(P[i].u,(x+rnd(&s))/W),mul(P[i].w,(y+rnd(&s))/H)));
        V e=directAt(p,P[i].nn,&s); e=add(e,mul(radiance(p,cosDir(P[i].nn,&s),4,&s,0,0),3.14159265f));
        float m=lum(e); if(m>60) e=mul(e,60/m); c=add(c,e); }
      float *d=o+(y*W+x)*3; d[0]=c.x/S; d[1]=c.y/S; d[2]=c.z/S; }
    char nm[64]; sprintf(nm,"%s.f32",P[i].n); save(nm,o,W*H*3); free(o); fprintf(stderr,"%s\n",P[i].n); }

  // a 3D grid of light samples filling the room, for everything else: at each point, the light arriving from 6 sides
  { int X=60,Y=23,Z=28, SV=S*3; float *o=calloc((size_t)X*Y*Z*19,4);
    #pragma omp parallel for schedule(dynamic,1) collapse(2)
    for (int z=0;z<Z;z++) for (int y=0;y<Y;y++) for (int x=0;x<X;x++) { size_t id=((size_t)z*Y+y)*X+x; R s=seed((77ull<<40)+id);
      V p0=v(-5+10.7f*(x+.5f)/X, 4.1f*(y+.5f)/Y, 5.0f*(z+.5f)/Z); float E[18]={0}; int bad=0;
      for (int q=0;q<SV;q++) { V p=add(p0,v((rnd(&s)-.5f)*.06f,(rnd(&s)-.5f)*.06f,(rnd(&s)-.5f)*.06f));
        V c[16],d[16]; float D[16],w[16],Wt=0; for(int i=0;i<nL;i++){ c[i]=lampAt(&L[i],p,&s,&d[i],&D[i]); w[i]=lum(c[i]); Wt+=w[i]; }
        V dd[2],rr[2]; int m=0;
        if (Wt>1e-7f) { float r=rnd(&s)*Wt; int i=0; while(i<nL-1&&(r-=w[i])>0)i++; float th; if(w[i]>0&&trace(p,d[i],D[i]-.004f,1,&th)<0){ dd[m]=d[i]; rr[m++]=mul(c[i],Wt/w[i]); } }
        float a=6.2831853f*rnd(&s), h=2*rnd(&s)-1, rad=sqrtf(1-h*h); V u=v(rad*cosf(a),h,rad*sinf(a)); int in=0;
        V g=radiance(p,u,4,&s,0,&in); bad+=in; float gm=lum(g); if(gm>20) g=mul(g,20/gm); dd[m]=u; rr[m++]=mul(g,4*3.14159265f);
        for(int j=0;j<m;j++){ float t[6]={dd[j].x,-dd[j].x,dd[j].y,-dd[j].y,dd[j].z,-dd[j].z}; for(int e=0;e<6;e++) if(t[e]>0){ E[e*3]+=rr[j].x*t[e]; E[e*3+1]+=rr[j].y*t[e]; E[e*3+2]+=rr[j].z*t[e]; } } }
      for(int e=0;e<18;e++) o[id*19+e]=E[e]/SV; o[id*19+18]=(float)bad/SV; }
    save("volume.f32",o,(size_t)X*Y*Z*19); fprintf(stderr,"volume\n"); }

  // a 360-degree picture from the middle of the room, used for reflections
  { int W=512,H=256; float *o=calloc(W*H*3,4); V p=v(.9f,1.45f,2.6f);
    #pragma omp parallel for schedule(dynamic,2)
    for (int y=0;y<H;y++) for (int x=0;x<W;x++) { R s=seed((99ull<<40)+y*W+x); V c=v(0,0,0);
      for (int q=0;q<S*2;q++) { float u=(x+rnd(&s))/W, t=(1-(y+rnd(&s))/H-.5f)*3.14159265f, a=(u-.5f)*6.2831853f; V d=v(cosf(t)*cosf(a),sinf(t),cosf(t)*sinf(a));
        V e=radiance(p,d,4,&s,1,0); float m=lum(e); if(m>30) e=mul(e,30/m); c=add(c,e); }
      float *d=o+(y*W+x)*3; d[0]=c.x/(S*2); d[1]=c.y/(S*2); d[2]=c.z/(S*2); }
    save("env.f32",o,W*H*3); fprintf(stderr,"env\n"); }
  return 0;
}
