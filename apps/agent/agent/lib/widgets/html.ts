/**
 * HTML de los widgets de Telegram (Bot API 10.4). Cada widget es un documento autocontenido que corre en
 * QuickJS, sin red: lee su estado (chat_data, JSON compacto que escribe el bot) y le pide cosas al bot con
 * TelegramWidget.request(). Límite: 4096 bytes comprimidos con zlib, por eso el JS es corto y sin librerías.
 * Formato del estado: ver widgets/data.ts.
 */

/** Quita la sangría (el JS lleva punto y coma en todas las sentencias, así que los saltos de línea no importan). */
function compact(html: string): string {
  return html
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

const STYLE = `
*{box-sizing:border-box}
body{margin:0;padding:10px 12px 12px;font:14px/1.35 system-ui,sans-serif}
.h{color:var(--tg-theme-hint-color);font-size:12px}
.r{display:flex;align-items:center;gap:8px}
.sp{flex:1}
.big{font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.5px}
.up{color:#2fa84f}.dn{color:var(--tg-theme-destructive-text-color,#e5533d)}
.ch{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.ch button{border:0;border-radius:14px;padding:4px 10px;font-size:12px;background:var(--tg-theme-secondary-bg-color);color:var(--tg-theme-text-color)}
.ch button.on{background:var(--tg-theme-button-color);color:var(--tg-theme-button-text-color)}
.bs{display:flex;align-items:flex-end;gap:2px;height:72px;margin:10px 0 2px}
.bs i{flex:1;background:var(--tg-theme-button-color);border-radius:3px 3px 0 0;min-height:2px}
.bs i.z{background:var(--tg-theme-secondary-bg-color)}
.bs i.a{background:#f5a623}
.ax{display:flex;justify-content:space-between;color:var(--tg-theme-hint-color);font-size:10px}
.bt{display:flex;gap:6px;margin-top:10px}
.bt button{flex:1}
.ti{min-height:17px;margin-top:4px}
.sec{margin:10px 0 4px;font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--tg-theme-hint-color)}
.pill{border-radius:9px;padding:1px 7px;font-size:11px;font-weight:600;color:#fff;background:#f5a623}
.pill.x{background:var(--tg-theme-destructive-text-color,#e5533d)}
`;

/** Ayudas comunes: D() estado, m() dinero, T() idioma, Q() pedido al bot, H() vibración. */
const PRELUDE = `
var W=window.TelegramWidget||{},L='es',E=0,P=0,S='',X=null;
function D(){if(X)return X;try{return JSON.parse(W.chatData)||{};}catch(e){return {};}}
function $(i){return document.getElementById(i);}
function q(s){return String(s).replace(/[&<>"]/g,function(c){return '&#'+c.charCodeAt(0)+';';});}
function T(a,b){return E?b:a;}
function I(d){L=d.l||'es';E=L.slice(0,2)=='en';P=/^(en|es-(MX|PE|GT|DO|HN|NI|US))/.test(L);S=d.c||'';}
function m(v,k){v=+v||0;var n=Math.abs(v),p=n.toFixed(k==null?(n>=1000?0:2):k).split('.'),i=p[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g,P?',':'.');return (v<0?'-':'')+S+(/[a-z]$/i.test(S)?' ':'')+i+(p[1]?(P?'.':',')+p[1]:'');}
function H(t,s){try{W.HapticFeedback[t](s);}catch(e){}}
function Q(d){try{return W.request(d);}catch(e){return Promise.reject(e);}}
var DW=['lun','mar','mié','jue','vie','sáb','dom'],DE=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],MO='ene feb mar abr may jun jul ago sep oct nov dic'.split(' '),ME='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
function dt(s,w){var d=new Date(s+'T12:00:00Z'),k=(d.getUTCDay()+6)%7,a=(w?(E?DE:DW)[k]+' ':'');return E?a+(E?ME:MO)[d.getUTCMonth()]+' '+d.getUTCDate():a+d.getUTCDate()+' '+MO[d.getUTCMonth()];}
function ad(s,n){var d=new Date(s+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function pc(a,b){if(!(b>0))return '';var p=Math.round((a-b)/b*100);return '<b class="'+(p>=0?'up':'dn')+'">'+(p>=0?'▲ ':'▼ ')+Math.abs(p)+'%</b> ';}
function bars(el,v,cls,tip){el.innerHTML='';var mx=Math.max.apply(0,v.concat([1]));v.forEach(function(x,j){var b=document.createElement('i');b.style.height=Math.max(3,x/mx*100)+'%';var c=cls&&cls(j,x);if(c)b.className=c;b.onclick=function(){H('selectionChanged');tip(j,x);};el.appendChild(b);});}
function go(d,el){H('impactOccurred','light');if(el)el.textContent='…';Q(d).then(function(r){if(r&&r.result&&r.result.charAt(0)=='{'){X=JSON.parse(r.result);R();}}).catch(function(){var t=$('ti');if(t)t.textContent=T('No pude hablar con el bot. Prueba de nuevo.','Could not reach the bot. Try again.');}).then(function(){if(el)R();});}
function on(){if(W.onEvent){W.onEvent('chatDataChanged',function(){X=null;R();});W.onEvent('themeChanged',R);}R();if(W.ready)W.ready();}
`;

function widget(body: string, script: string): string {
  return compact(`<style>${STYLE}</style>\n${body}\n<script>${PRELUDE}\n${script}\non();</script>`);
}

/**
 * Panel "Hoy": ventas del día en vivo. Lo fija el bot arriba del chat y lo actualiza con cada venta.
 * Estado: {l,c,n?,d,s,q,g?,y,h:[24],k,u,o}
 */
export const PANEL_HTML = widget(
  `<div class="r"><b id="t"></b><span class="sp"></span><span class="h" id="u"></span></div>
<div class="r" style="align-items:baseline;margin-top:4px"><span class="big" id="s"></span><span class="sp"></span><span class="h" id="v"></span></div>
<div class="h" id="k"></div>
<div class="bs" id="b"></div><div class="ax" id="ax"></div>
<div class="h ti" id="ti"></div>
<div class="bt"><button id="lo" onclick="go('pn:lo',this)" hidden></button></div>
<div class="bt"><button onclick="go('pn:ch')" id="b1"></button><button onclick="go('pn:pos')" id="b2"></button></div>`,
  `function R(){var d=D();I(d);
$('t').textContent=T('Hoy','Today')+' · '+dt(d.d||'2000-01-01',1);
$('u').textContent=d.u?'● '+T('en vivo · ','live · ')+d.u:'';
$('s').textContent=m(d.s);
$('v').innerHTML=d.y>0?pc(d.s,d.y)+T('vs ayer','vs yesterday'):'';
var q=d.q||0;$('k').textContent=q+' '+T(q==1?'venta':'ventas',q==1?'sale':'sales')+(q?' · '+T('ticket ','avg ')+m(d.s/q):'')+(d.g!=null?' · '+T('ganancia ~','profit ~')+m(d.g):'');
var h=d.h||[],a=8,z=20,o=d.o==null?23:d.o;h.forEach(function(x,i){if(x>0){a=Math.min(a,i);z=Math.max(z,i);}});
var v=h.slice(a,z+1);bars($('b'),v,function(j){return a+j>o?'z':a+j==o?'a':'';},function(j,x){$('ti').textContent=(a+j)+':00 – '+(a+j+1)+':00 · '+m(x);});
$('ax').innerHTML='<span>'+a+':00</span><span>'+Math.round((a+z)/2)+':00</span><span>'+z+':00</span>';
var lo=$('lo');lo.hidden=!(d.k>0);lo.textContent='⚠️ '+d.k+' '+T(d.k==1?'producto por reponer':'productos por reponer',d.k==1?'product to restock':'products to restock');
$('b1').textContent='📈 '+T('Gráficos','Charts');$('b2').textContent='🧾 '+T('Caja rápida','Quick sale');}
if(W.onEvent)W.onEvent('activated',function(){Q('pn:r').catch(function(){});});`,
);

/**
 * Gráficos con pestañas (ventas por día, productos, pagos, horas) y rango 7/30/90 días.
 * Estado: {l,c,k:'d'|'p'|'m'|'h',r,s,v:[],x?:[],t,p?,w?,g?:[],o?}
 */
export const CHART_HTML = widget(
  `<div class="ch" id="tb"></div>
<div class="r" style="align-items:baseline"><span class="big" id="s"></span><span class="sp"></span><span class="h" id="v"></span></div>
<div class="h" id="sub"></div>
<div id="c"></div>
<div class="h ti" id="ti"></div>
<div class="ch" id="rg"></div>`,
  `var K=[['d','Ventas','Sales'],['p','Productos','Products'],['m','Pagos','Payments'],['h','Horas','Hours']],PAL=['var(--tg-theme-button-color)','#f5a623','#2fa84f','#a259ff','#e5533d','#14b8c4'];
function tb(d){$('tb').innerHTML='';K.forEach(function(k){var b=document.createElement('button');b.textContent=T(k[1],k[2]);if(d.k==k[0])b.className='on';b.onclick=function(){go('ch:'+k[0]+':'+(d.r||30),b);};$('tb').appendChild(b);});
$('rg').innerHTML='';if(d.k!='h')[7,30,90].forEach(function(n){var b=document.createElement('button');b.textContent=n+T(' días',' days');if(d.r==n)b.className='on';b.onclick=function(){go('ch:'+d.k+':'+n,b);};$('rg').appendChild(b);});}
function R(){var d=D();I(d);tb(d);var c=$('c'),v=d.v||[],x=d.x||[];$('ti').textContent='';
$('s').textContent=d.k=='h'?'':m(d.t);$('v').innerHTML=d.p>0?pc(d.t,d.p)+T('vs periodo anterior','vs previous period'):'';
$('sub').textContent=d.k=='h'?T('Ventas por día y hora, últimas 4 semanas','Sales by weekday and hour, last 4 weeks'):d.w?T('por semana','per week'):'';
if(d.k=='d'){c.innerHTML='<div class="bs" id="b" style="height:110px"></div><div class="ax" id="ax"></div>';var st=d.w?7:1;
bars($('b'),v,null,function(j,y){var a=ad(d.s,j*st);$('ti').textContent=(st>1?T('semana del ','week of ')+dt(a):dt(a,1))+' · '+m(y);});
$('ax').innerHTML='<span>'+dt(d.s)+'</span><span>'+dt(ad(d.s,(v.length-1)*st))+'</span>';}
else if(d.k=='p'){var mx=Math.max.apply(0,v.concat([1]));c.innerHTML=x.map(function(n,i){return '<div style="margin:7px 0"><div class="r"><span style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">'+q(n)+'</span><span class="sp"></span><b>'+m(v[i])+'</b></div><div style="height:6px;border-radius:3px;margin-top:3px;width:'+Math.max(2,v[i]/mx*100)+'%;background:'+PAL[i%6]+'"></div></div>';}).join('');}
else if(d.k=='m'){var tot=v.reduce(function(a,b){return a+b;},0)||1,off=0,r=15.915,sv='<svg viewBox="0 0 42 42" width="120" height="120" style="flex:none">';v.forEach(function(y,i){var p=y/tot*100;sv+='<circle cx="21" cy="21" r="'+r+'" fill="none" stroke-width="7" style="stroke:'+PAL[i%6]+'" stroke-dasharray="'+p+' '+(100-p)+'" stroke-dashoffset="'+(25-off)+'"/>';off+=p;});
c.innerHTML='<div class="r" style="margin-top:8px">'+sv+'</svg><div style="flex:1">'+x.map(function(n,i){return '<div class="r" style="margin:5px 0"><i style="width:9px;height:9px;border-radius:5px;background:'+PAL[i%6]+'"></i><span>'+q(n)+'</span><span class="sp"></span><b>'+Math.round(v[i]/tot*100)+'%</b></div>';}).join('')+'</div></div>';}
else{var g=d.g||[],o=d.o||0,n=(g[0]||'').length,cw=92/Math.max(n,1),sv='<svg viewBox="0 0 100 64" width="100%">';g.forEach(function(row,y){sv+='<text x="0" y="'+(y*8+12)+'" font-size="5" style="fill:var(--tg-theme-hint-color)">'+(E?DE:DW)[y].slice(0,2)+'</text>';for(var i=0;i<n;i++){var k=+row.charAt(i);sv+='<rect x="'+(8+i*cw)+'" y="'+(y*8+7)+'" width="'+(cw-.6)+'" height="7.2" rx="1" fill-opacity="'+(k?0.15+k*0.095:0.06)+'" style="fill:var(--tg-theme-button-color)"/>';}});
for(var i=0;i<n;i+=3)sv+='<text x="'+(8+i*cw)+'" y="4.5" font-size="4" style="fill:var(--tg-theme-hint-color)">'+(o+i)+'h</text>';c.innerHTML=sv+'</svg>';$('ti').textContent=d.b?T('Tu mejor momento: ','Your best time: ')+d.b:'';}}`,
);

/**
 * Caja rápida: toca productos para armar la venta y cobra con un medio de pago. El pedido al bot lleva
 * índices de la lista ("s:<medio>:<i>x<cantidad>,…"), así cabe en 64 bytes.
 * Estado: {l,c,p:[[nombre,precio,stock]],m:[medios]}
 */
export const POS_HTML = widget(
  `<div class="r"><b id="t"></b><span class="sp"></span><span class="h" id="hi"></span></div>
<div id="g" style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px"></div>
<div class="r" style="margin-top:10px"><span class="big" id="tot" style="font-size:22px"></span><span class="sp"></span><span class="ch" style="margin:0"><button id="cl" onclick="Z()"></button></span></div>
<div class="bt" id="pm"></div>
<div class="ti" id="ti"></div>`,
  `var C={},B=0;
function Z(){C={};H('selectionChanged');R();}
function A(i,n){var d=D(),p=d.p[i],q=(C[i]||0)+n;if(q<0)return;if(q>p[2]){H('notificationOccurred','warning');$('ti').textContent=T('Solo hay ','Only ')+p[2]+T(' en stock',' in stock');return;}H('selectionChanged');if(q)C[i]=q;else delete C[i];R();}
function P(mi,el){var k=Object.keys(C);if(!k.length||B)return;var s='s:'+mi+':'+k.map(function(i){return i+'x'+C[i];}).join(',');if(s.length>64){$('ti').textContent=T('Demasiados productos: cobra en dos partes.','Too many items: split the sale.');return;}
B=1;el.textContent='…';Q(s).then(function(r){var a={};try{a=JSON.parse(r.result||'{}');}catch(e){}B=0;if(a.n){C={};H('notificationOccurred','success');R();$('ti').innerHTML='<b class="up">✓ '+T('Venta #','Sale #')+a.n+' · '+m(a.t)+'</b>'+(a.w?'<div class="h">⚠️ '+q(a.w)+'</div>':'');}else{H('notificationOccurred','error');R();$('ti').innerHTML='<span class="dn">'+q(a.e||T('No se pudo registrar.','Could not record it.'))+'</span>';}}).catch(function(){B=0;R();$('ti').innerHTML='<span class="dn">'+T('No pude hablar con el bot.','Could not reach the bot.')+'</span>';});}
function R(){var d=D();I(d);var p=d.p||[],g=$('g'),t=0,n=0;$('t').textContent='🧾 '+T('Caja rápida','Quick sale');$('hi').textContent=T('toca para sumar','tap to add');g.innerHTML='';
p.forEach(function(x,i){var c=C[i]||0;t+=c*x[1];n+=c;var b=document.createElement('button');b.style.cssText='text-align:left;padding:8px;border-radius:10px;border:0;position:relative;background:var(--tg-theme-secondary-bg-color);color:var(--tg-theme-text-color)'+(c?';box-shadow:inset 0 0 0 2px var(--tg-theme-button-color)':'');
b.innerHTML='<div style="font-size:13px;line-height:1.2;max-height:32px;overflow:hidden">'+q(x[0])+'</div><div class="r" style="margin-top:3px"><b>'+m(x[1])+'</b><span class="sp"></span><span class="h">'+x[2]+'</span></div>'+(c?'<span style="position:absolute;top:-5px;right:-5px;min-width:20px;border-radius:10px;padding:1px 6px;font-size:12px;font-weight:700;background:var(--tg-theme-button-color);color:var(--tg-theme-button-text-color)">'+c+'</span>':'');
b.onclick=function(){A(i,1);};b.oncontextmenu=function(e){e.preventDefault();A(i,-1);};g.appendChild(b);});
$('tot').textContent=m(t);$('cl').textContent=n?T('Vaciar','Clear')+' ('+n+')':T('mantén para restar','hold to remove');$('cl').disabled=!n;
var pm=$('pm');pm.innerHTML='';(d.m||[]).forEach(function(x,i){var b=document.createElement('button');b.textContent=T('Cobrar ','Charge ')+x;b.disabled=!n;b.onclick=function(){P(i,b);};pm.appendChild(b);});}`,
);

/**
 * Briefing de la mañana: cómo fue ayer, la semana, el mes, qué se acaba pronto y qué costos subieron.
 * Estado: {l,c,d,s,a,w:[7],m:[mes,mesAnterior],g?,r:[[nombre,días,stock]],x:[[nombre,%,precioSugerido]],z}
 */
export const BRIEFING_HTML = widget(
  `<div class="r"><b id="t"></b><span class="sp"></span><span class="h" id="dd"></span></div>
<div class="h" style="margin-top:6px" id="l1"></div>
<div class="r" style="align-items:baseline"><span class="big" id="s"></span><span class="sp"></span><span class="h" id="v"></span></div>
<div class="bs" id="b" style="height:48px"></div><div class="ax" id="ax"></div>
<div class="h" id="mo" style="margin-top:6px"></div>
<div id="rs"></div><div id="cs"></div>
<div class="h" id="z" style="margin-top:8px"></div>
<div class="h ti" id="ti"></div>
<div class="bt"><button onclick="go('bf:po',this)" id="b1"></button><button onclick="go('bf:ch')" id="b2"></button></div>`,
  `function R(){var d=D();I(d);var w=d.w||[];$('t').textContent='☀️ '+T('Buenos días','Good morning');$('dd').textContent=dt(ad(d.d,1),1);
$('l1').textContent=T('Ayer vendiste','Yesterday you sold');$('s').textContent=m(d.s);
$('v').innerHTML=d.a>0?pc(d.s,d.a)+T('vs un '+DW[(new Date(d.d+'T12:00:00Z').getUTCDay()+6)%7]+' normal','vs a usual '+DE[(new Date(d.d+'T12:00:00Z').getUTCDay()+6)%7]):'';
bars($('b'),w,function(j){return j==w.length-1?'a':'';},function(j,x){$('ti').textContent=dt(ad(d.d,j-w.length+1),1)+' · '+m(x);});
$('ax').innerHTML='<span>'+dt(ad(d.d,1-w.length))+'</span><span>'+dt(d.d)+'</span>';
var mm=d.m||[0,0];$('mo').innerHTML=T('Este mes: ','This month: ')+'<b>'+m(mm[0])+'</b> '+(mm[1]>0?pc(mm[0],mm[1])+T('vs mes pasado','vs last month'):'')+(d.g!=null?' · '+T('ganancia ~','profit ~')+m(d.g):'');
var r=d.r||[];$('rs').innerHTML=r.length?'<div class="sec">'+T('Se acaban pronto','Running out soon')+'</div>'+r.map(function(x){var k=x[1];return '<div class="r" style="margin:4px 0"><span>'+q(x[0])+'</span><span class="sp"></span><span class="pill'+(k<=1?' x':'')+'">'+(k<=0?T('agotado','out'):k<1?T('hoy','today'):Math.round(k)+T(k<1.5?' día':' días',k<1.5?' day':' days'))+'</span></div>';}).join(''):'';
var x=d.x||[];$('cs').innerHTML=x.length?'<div class="sec">'+T('Costos que cambiaron','Cost changes')+'</div>'+x.map(function(c){return '<div style="margin:4px 0">'+q(c[0])+' <b class="'+(c[1]>0?'dn':'up')+'">'+(c[1]>0?'+':'')+Math.round(c[1]*100)+'%</b>'+(c[2]?'<div class="h">'+T('Precio sugerido para mantener tu margen: ','Suggested price to keep your margin: ')+m(c[2])+'</div>':'')+'</div>';}).join(''):'';
$('z').textContent=d.z>0?'💤 '+d.z+T(' productos sin ventas en 30 días',' products with no sales in 30 days'):'';
$('b1').textContent='🧾 '+T('Lista de pedido','Restock list');$('b2').textContent='📈 '+T('Gráficos','Charts');}`,
);

export const WIDGET_HTML = { panel: PANEL_HTML, chart: CHART_HTML, pos: POS_HTML, briefing: BRIEFING_HTML } as const;
export type WidgetKind = keyof typeof WIDGET_HTML;
