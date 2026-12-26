// Agenda M: avisos (notificaciones push) y número del día en el icono
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',()=>{});
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch(x){d={title:'Agenda M',body:e.data?e.data.text():''}}
 e.waitUntil((async()=>{let on=false;try{const c=await caches.open('agenda-m-flags'),r=await c.match('badge-flag');on=!!r&&(await r.text())==='1'}catch(x){}
  try{if(on&&d.badge&&self.navigator.setAppBadge)await self.navigator.setAppBadge(d.badge);else if(!on&&self.navigator.clearAppBadge)await self.navigator.clearAppBadge()}catch(x){}
  await self.registration.showNotification(d.title||'Agenda M',{body:d.body||'',icon:'icon-192.png',badge:'icon-192.png',tag:d.tag||('agenda-'+Date.now()),renotify:true,silent:false,data:{k:d.k||''}})})())});
self.addEventListener('notificationclick',e=>{e.notification.close();const k=(e.notification.data||{}).k||'';e.waitUntil((async()=>{const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});if(cs.length){if(k)cs[0].postMessage({open:k});return cs[0].focus()}return self.clients.openWindow(self.registration.scope+(k?'?open='+encodeURIComponent(k):''))})())});
