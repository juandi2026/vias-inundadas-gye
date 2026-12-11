(function () {
  'use strict';
  var CFG = window.VIAS_CFG || {};
  var VALHALLA = 'https://valhalla1.openstreetmap.de/route';
  var NOMINATIM = 'https://nominatim.openstreetmap.org';
  var GYE_BOX = '-80.10,-1.95,-79.80,-2.35';
  var NIVEL = {
    intransitable: { txt: 'No se puede pasar', color: '#d7261e', sev: 3 },
    altos: { txt: 'Solo carros altos', color: '#e08a00', sev: 2 },
    precaucion: { txt: 'Hay agua, con cuidado', color: '#d4b100', sev: 1 }
  };
  var ESTADO = {
    cerrada: { txt: 'Cerrada', sev: 3 }, agua: { txt: 'Con agua', sev: 2 },
    restringida: { txt: 'Paso restringido', sev: 2 }, precaucion: { txt: 'Precaución', sev: 1 },
    habilitada: { txt: 'Habilitada', sev: 0 }
  };
  var OFI_COLOR = '#6a3fb5';
  var DIA = 86400000;

  // ---------- utilidades ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, opts, kids) {
    var n = document.createElement(tag); opts = opts || {};
    if (opts.cls) n.className = opts.cls;
    if (opts.text != null) n.textContent = opts.text;
    if (opts.attrs) for (var k in opts.attrs) n.setAttribute(k, opts.attrs[k]);
    if (opts.on) for (var e in opts.on) n.addEventListener(e, opts.on[e]);
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function safeUrl(u) { return typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) ? u : null; }
  function hace(ts) {
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'hace un momento';
    if (m < 60) return 'hace ' + m + ' min';
    var h = Math.round(m / 60); if (h < 24) return 'hace ' + h + ' h';
    var d = Math.round(h / 24); return 'hace ' + d + (d === 1 ? ' día' : ' días');
  }
  function fechaCorta(iso) {
    var p = String(iso).split('-'); var meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return p.length === 3 ? (+p[2]) + ' ' + meses[+p[1] - 1] : iso;
  }
  function horaHasta(ts) { var d = new Date(ts); return d.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' }); }
  function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }
  function metros(a, b) { // a,b = [lat,lng]
    var R = 6371000, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function distPuntoSegmento(p, a, b) { // metros, proyección local
    var k = 111320, c = Math.cos(p[0] * Math.PI / 180);
    var ax = (a[1] - p[1]) * k * c, ay = (a[0] - p[0]) * k, bx = (b[1] - p[1]) * k * c, by = (b[0] - p[0]) * k;
    var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    var x = ax + t * dx, y = ay + t * dy; return Math.sqrt(x * x + y * y);
  }
  function distALinea(p, line) {
    var m = Infinity; for (var i = 1; i < line.length; i++) m = Math.min(m, distPuntoSegmento(p, line[i - 1], line[i]));
    return line.length === 1 ? metros(p, line[0]) : m;
  }
  function decodePolyline6(str) {
    var idx = 0, lat = 0, lng = 0, out = [];
    while (idx < str.length) {
      var res = 0, sh = 0, b;
      do { b = str.charCodeAt(idx++) - 63; res |= (b & 31) << sh; sh += 5; } while (b >= 32);
      lat += (res & 1) ? ~(res >> 1) : (res >> 1);
      res = 0; sh = 0;
      do { b = str.charCodeAt(idx++) - 63; res |= (b & 31) << sh; sh += 5; } while (b >= 32);
      lng += (res & 1) ? ~(res >> 1) : (res >> 1);
      out.push([lat / 1e6, lng / 1e6]);
    }
    return out;
  }
  // puntos [lat,lng] cada ~paso metros a lo largo de una geometría
  function muestrear(latlngs, paso) {
    if (latlngs.length === 1) return latlngs.slice();
    var out = [latlngs[0]];
    for (var i = 1; i < latlngs.length; i++) {
      var a = latlngs[i - 1], b = latlngs[i], d = metros(a, b), n = Math.floor(d / paso);
      for (var j = 1; j <= n; j++) out.push([a[0] + (b[0] - a[0]) * j * paso / d, a[1] + (b[1] - a[1]) * j * paso / d]);
      if (d % paso > paso / 3) out.push(b);
    }
    return out;
  }
  function geomLatLngs(g) {
    if (!g || !g.coordinates) return [];
    if (g.type === 'Point') return [[g.coordinates[1], g.coordinates[0]]];
    return g.coordinates.map(function (c) { return [c[1], c[0]]; });
  }

  // ---------- Supabase (REST) ----------
  function sbHeaders(json) {
    var h = { apikey: CFG.supabaseKey };
    if (/^eyJ/.test(CFG.supabaseKey || '')) h.Authorization = 'Bearer ' + CFG.supabaseKey;
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function sbGet(path) {
    return fetch(CFG.supabaseUrl + '/rest/v1/' + path, { headers: sbHeaders() }).then(function (r) {
      if (!r.ok) throw new Error('Error ' + r.status); return r.json();
    });
  }
  function sbRpc(fn, body) {
    return fetch(CFG.supabaseUrl + '/rest/v1/rpc/' + fn, { method: 'POST', headers: sbHeaders(true), body: JSON.stringify(body) })
      .then(function (r) { return r.text().then(function (t) { var j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { }
        if (!r.ok) throw new Error((j && j.message) || ('Error ' + r.status)); return j; }); });
  }

  // ---------- mapa ----------
  var map = L.map('map', { zoomControl: true, preferCanvas: false }).setView([-2.17, -79.91], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  map.attributionControl.addAttribution('Rutas: <a href="https://valhalla1.openstreetmap.de/">FOSSGIS Valhalla</a>');
  var capaDatos = L.layerGroup().addTo(map);
  var capaRuta = L.layerGroup().addTo(map);
  var capaRep = L.layerGroup().addTo(map);

  var datos = { reportes: [], oficiales: [] };
  var items = []; // normalizados

  function normalizar() {
    var votos = store('vias_votos') || {};
    items = [];
    datos.reportes.forEach(function (r) {
      var n = NIVEL[r.nivel]; if (!n) return;
      items.push({ kind: 'us', id: r.id, via: r.via, detalle: r.detalle, autor: r.autor, nivel: r.nivel, sev: n.sev, color: n.color,
        txt: n.txt, ts: Date.parse(r.creado), expira: Date.parse(r.expira), sigue: r.sigue, paso: r.paso, ll: geomLatLngs(r.geom),
        votado: votos[r.id] || null, evitar: n.sev >= 2, old: false });
    });
    datos.oficiales.forEach(function (o) {
      var e = ESTADO[o.estado]; if (!e) return;
      var ts = Date.parse(o.fecha + 'T12:00:00-05:00');
      var old = Date.now() - ts > 2 * DIA;
      items.push({ kind: 'of', id: o.id, via: o.via, tramo: o.tramo, detalle: o.detalle, alterna: o.alterna, estado: o.estado, sev: e.sev,
        color: OFI_COLOR, txt: e.txt, ts: ts, fecha: o.fecha, fuente: o.fuente, url: safeUrl(o.url), aprox: o.aproximado,
        ll: geomLatLngs(o.geom), old: old, evitar: e.sev >= 2 && !o.aproximado && !old });
    });
    items.sort(function (a, b) { return (a.old - b.old) || (b.sev - a.sev) || (b.ts - a.ts); });
  }

  function popupDe(it) {
    var box = el('div', { cls: 'pop' });
    box.appendChild(el('div', { cls: 't', text: it.via }));
    box.appendChild(el('div', { text: it.txt + (it.tramo ? ' · ' + it.tramo : '') }));
    if (it.detalle) box.appendChild(el('div', { text: it.detalle }));
    if (it.kind === 'us') {
      box.appendChild(el('div', { cls: 'm', text: 'Reporte de ' + (it.autor || 'un usuario') + ', ' + hace(it.ts) + '. Se borra a las ' + horaHasta(it.expira) + ' · No verificado' }));
      if (it.sigue || it.paso) box.appendChild(el('div', { cls: 'm', text: it.sigue + ' dicen que sigue igual, ' + it.paso + ' que ya pasó.' }));
      if (!it.votado) {
        box.appendChild(el('div', { cls: 'acts' }, [
          el('button', { text: 'Sigue igual', attrs: { type: 'button' }, on: { click: function () { votar(it, 'sigue'); } } }),
          el('button', { text: 'Ya pasó', attrs: { type: 'button' }, on: { click: function () { votar(it, 'paso'); } } })
        ]));
      } else box.appendChild(el('div', { cls: 'm', text: 'Ya votaste en este reporte.' }));
    } else {
      var m = el('div', { cls: 'm' }, ['Fuente: ' + it.fuente + ', ' + fechaCorta(it.fecha) + '. ']);
      if (it.url) m.appendChild(el('a', { text: 'Ver nota', attrs: { href: it.url, target: '_blank', rel: 'noopener noreferrer' } }));
      box.appendChild(m);
      if (it.alterna) box.appendChild(el('div', { cls: 'm', text: 'Alterna: ' + it.alterna }));
      if (it.aprox) box.appendChild(el('div', { cls: 'm', text: 'Ubicación aproximada: la fuente no da el punto exacto.' }));
      if (it.old) box.appendChild(el('div', { cls: 'm', text: 'Tiene más de 2 días y puede haber cambiado.' }));
    }
    return box;
  }

  function dibujar() {
    capaDatos.clearLayers();
    items.slice().reverse().forEach(function (it) {
      var lyr, ll = it.ll; if (!ll.length) return;
      if (it.kind === 'us') {
        if (ll.length === 1) lyr = L.circleMarker(ll[0], { radius: 9, color: '#fff', weight: 2, fillColor: it.color, fillOpacity: 0.95 });
        else lyr = L.featureGroup([L.polyline(ll, { color: '#fff', weight: 10, opacity: 0.9 }), L.polyline(ll, { color: it.color, weight: 6 })]);
      } else {
        var o = it.old ? 0.45 : 0.9;
        if (ll.length === 1) lyr = L.circleMarker(ll[0], { radius: it.aprox ? 14 : 9, color: OFI_COLOR, weight: 2, dashArray: it.aprox ? '4 4' : null, fillColor: OFI_COLOR, fillOpacity: it.aprox ? 0.12 * o : 0.6 * o, opacity: o });
        else lyr = L.polyline(ll, { color: OFI_COLOR, weight: 6, dashArray: '8 6', opacity: o });
      }
      lyr.bindPopup(function () { return popupDe(it); });
      it.layer = lyr; lyr.addTo(capaDatos);
    });
  }

  function listar() {
    var ul = $('lista'); ul.textContent = '';
    var activos = items.filter(function (i) { return !i.old; }).length;
    $('estado').textContent = items.length ? (activos + (activos === 1 ? ' novedad vigente' : ' novedades vigentes') + (items.length > activos ? ', ' + (items.length - activos) + ' antiguas al final.' : '.')) : 'No hay novedades registradas ahora. Si ves una calle inundada, repórtala.';
    items.forEach(function (it) {
      var li = el('li', { cls: (it.kind === 'us' ? 'b-' + it.nivel : 'b-' + it.estado) + (it.old ? ' old' : '') });
      li.appendChild(el('div', { cls: 't', text: it.via }));
      li.appendChild(el('div', { text: it.txt + (it.tramo ? ' · ' + it.tramo : '') }));
      var meta = it.kind === 'us'
        ? [el('span', { cls: 'tag', text: 'Usuario' }), (it.autor ? it.autor + ', ' : '') + hace(it.ts) + ' · se borra ' + horaHasta(it.expira)]
        : [el('span', { cls: 'tag', text: 'Oficial/prensa' }), it.fuente + ', ' + fechaCorta(it.fecha) + (it.aprox ? ' · ubicación aproximada' : '')];
      li.appendChild(el('div', { cls: 'm' }, meta));
      li.addEventListener('click', function () {
        if (!it.layer) return;
        if (it.ll.length === 1) map.setView(it.ll[0], 16); else map.fitBounds(L.latLngBounds(it.ll), { maxZoom: 17 });
        it.layer.openPopup ? it.layer.openPopup() : null;
        if (window.innerWidth <= 760) $('map').scrollIntoView({ behavior: 'smooth' });
      });
      ul.appendChild(li);
    });
  }

  function cargar() {
    if (!CFG.supabaseUrl || !CFG.supabaseKey) { $('estado').textContent = 'Falta conectar la base de datos de reportes.'; return Promise.resolve(); }
    return Promise.all([
      sbGet('reportes?select=id,creado,expira,nivel,via,detalle,autor,geom,sigue,paso&order=creado.desc&limit=500'),
      sbGet('oficiales?select=id,fecha,fuente,url,via,tramo,estado,detalle,alterna,geom,aproximado&order=fecha.desc&limit=300')
    ]).then(function (r) {
      datos.reportes = r[0]; datos.oficiales = r[1]; normalizar(); dibujar(); listar();
    }).catch(function () { $('estado').textContent = 'No pude cargar las novedades. Revisa tu conexión; reintento en un minuto.'; });
  }

  function votar(it, tipo) {
    sbRpc('votar', { p_id: it.id, p_tipo: tipo }).then(function () {
      var v = store('vias_votos') || {}; v[it.id] = tipo; store('vias_votos', v); map.closePopup(); cargar();
    }).catch(function (e) { window.console && console.warn(e); });
  }

  // ---------- pestañas ----------
  var modo = null; // 'rep' | 'pick-desde' | 'pick-hasta'
  document.querySelectorAll('.tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.tabs button').forEach(function (x) { x.setAttribute('aria-selected', x === b ? 'true' : 'false'); });
      ['nov', 'ruta', 'rep'].forEach(function (t) { $('tab-' + t).hidden = t !== b.dataset.tab; });
      modo = b.dataset.tab === 'rep' ? 'rep' : null;
      $('map').style.cursor = modo ? 'crosshair' : '';
    });
  });

  // ---------- ubicación ----------
  var yoMarker = null;
  function ubicar(cb) {
    if (!navigator.geolocation) { cb(null, 'Tu navegador no comparte la ubicación.'); return; }
    navigator.geolocation.getCurrentPosition(function (p) {
      var ll = [p.coords.latitude, p.coords.longitude];
      if (yoMarker) yoMarker.setLatLng(ll); else yoMarker = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 3, fillColor: '#1d6fb8', fillOpacity: 1 }).addTo(map);
      cb(ll);
    }, function () { cb(null, 'No pude obtener tu ubicación. Revisa el permiso del navegador.'); }, { enableHighAccuracy: true, timeout: 10000 });
  }
  $('btnYo').addEventListener('click', function () { ubicar(function (ll) { if (ll) map.setView(ll, 16); }); });

  // ---------- geocodificación ----------
  var lugares = { desde: null, hasta: null };
  var marcas = { desde: null, hasta: null };
  function fijar(cual, ll, nombre) {
    lugares[cual] = { ll: ll, nombre: nombre };
    $(cual).value = nombre;
    if (marcas[cual]) marcas[cual].setLatLng(ll);
    else marcas[cual] = L.marker(ll, { title: cual === 'desde' ? 'Salida' : 'Llegada' }).addTo(capaRuta);
    marcas[cual].bindTooltip(cual === 'desde' ? 'Salida' : 'Llegada');
    $('sug-' + cual).textContent = '';
  }
  function buscarLugar(cual) {
    var q = $(cual).value.trim(); var ul = $('sug-' + cual); ul.textContent = '';
    if (q.length < 3) return;
    var url = NOMINATIM + '/search?format=jsonv2&limit=5&countrycodes=ec&accept-language=es&bounded=1&viewbox=' + GYE_BOX + '&q=' + encodeURIComponent(q);
    fetch(url).then(function (r) { return r.json(); }).then(function (res) {
      ul.textContent = '';
      if (!res.length) { ul.appendChild(el('li', { text: 'No encontré ese lugar en Guayaquil. Prueba con otra dirección o toca Mapa.' })); return; }
      res.forEach(function (x) {
        ul.appendChild(el('li', { text: x.display_name, on: { click: function () { fijar(cual, [+x.lat, +x.lon], x.display_name.split(',').slice(0, 2).join(',')); map.setView([+x.lat, +x.lon], 15); } } }));
      });
    }).catch(function () { ul.appendChild(el('li', { text: 'No pude buscar la dirección ahora.' })); });
  }
  ['desde', 'hasta'].forEach(function (c) {
    var t; $(c).addEventListener('input', function () { lugares[c] = null; clearTimeout(t); t = setTimeout(function () { buscarLugar(c); }, 700); });
    $(c).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(t); buscarLugar(c); } });
  });
  document.querySelectorAll('[data-pick]').forEach(function (b) {
    b.addEventListener('click', function () {
      modo = 'pick-' + b.dataset.pick;
      document.querySelectorAll('[data-pick]').forEach(function (x) { x.classList.toggle('on', x === b); });
      $('map').style.cursor = 'crosshair';
      if (window.innerWidth <= 760) $('map').scrollIntoView({ behavior: 'smooth' });
    });
  });
  $('desdeYo').addEventListener('click', function () {
    ubicar(function (ll, err) { if (ll) fijar('desde', ll, 'Mi ubicación'); else $('rutaRes').textContent = err; });
  });
  function nombreDe(ll) {
    return fetch(NOMINATIM + '/reverse?format=jsonv2&zoom=17&accept-language=es&lat=' + ll[0] + '&lon=' + ll[1])
      .then(function (r) { return r.json(); })
      .then(function (x) { var a = x.address || {}; return a.road || a.pedestrian || a.neighbourhood || a.suburb || ''; })
      .catch(function () { return ''; });
  }

  // ---------- rutas ----------
  function valhalla(desde, hasta, excluir, alternas) {
    var req = {
      locations: [{ lat: desde[0], lon: desde[1] }, { lat: hasta[0], lon: hasta[1] }],
      costing: 'auto', units: 'kilometers', language: 'es-ES',
      directions_options: { units: 'kilometers', language: 'es-ES' }
    };
    if (excluir && excluir.length) req.exclude_locations = excluir.map(function (p) { return { lat: +p[0].toFixed(6), lon: +p[1].toFixed(6) }; });
    if (alternas) req.alternates = alternas;
    return fetch(VALHALLA + '?json=' + encodeURIComponent(JSON.stringify(req))).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j.trip) { var e = new Error(j && (j.error || j.status_message) || 'sin ruta'); e.code = j && j.error_code; throw e; }
        var out = [j].concat(j.alternates || []).map(function (x) {
          var line = []; x.trip.legs.forEach(function (lg) { line = line.concat(decodePolyline6(lg.shape)); });
          return { line: line, km: x.trip.summary.length, min: Math.round(x.trip.summary.time / 60), legs: x.trip.legs };
        });
        return out;
      });
    });
  }
  function afectaciones(line, umbral) {
    return items.filter(function (it) { return !it.old && it.ll.length; }).filter(function (it) {
      var pts = muestrear(it.ll, 40);
      for (var i = 0; i < pts.length; i++) if (distALinea(pts[i], line) < (it.aprox ? 300 : umbral)) return true;
      return false;
    });
  }
  function puntosAEvitar() {
    var pts = [];
    items.filter(function (it) { return it.evitar; }).forEach(function (it) { pts = pts.concat(muestrear(it.ll, 60)); });
    return pts.slice(0, 50);
  }
  function enlaceGoogle(line, desde, hasta) {
    var wp = [], n = line.length;
    [0.25, 0.5, 0.75].forEach(function (f) { var p = line[Math.floor(n * f)]; if (p) wp.push(p[0].toFixed(5) + ',' + p[1].toFixed(5)); });
    return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + desde[0].toFixed(5) + ',' + desde[1].toFixed(5) +
      '&destination=' + hasta[0].toFixed(5) + ',' + hasta[1].toFixed(5) + '&waypoints=' + encodeURIComponent(wp.join('|'));
  }
  function listaAfect(afs) {
    var ul = el('ul');
    afs.forEach(function (a) { ul.appendChild(el('li', { text: a.via + ': ' + a.txt + (a.kind === 'of' ? ' (oficial' + (a.aprox ? ', ubicación aproximada)' : ')') : ' (usuario, ' + hace(a.ts) + ')') })); });
    return ul;
  }
  $('btnRuta').addEventListener('click', function () {
    var box = $('rutaRes'); box.textContent = '';
    if (!lugares.desde || !lugares.hasta) { box.appendChild(el('p', { cls: 'note', text: 'Elige la salida y la llegada de la lista de sugerencias, o tócalas en el mapa.' })); return; }
    var d = lugares.desde.ll, h = lugares.hasta.ll;
    var btn = $('btnRuta'); btn.disabled = true; btn.textContent = 'Buscando…';
    capaRuta.eachLayer(function (l) { if (l !== marcas.desde && l !== marcas.hasta) capaRuta.removeLayer(l); });
    var evitar = [];
    // recarga las novedades antes de calcular, para no usar datos de hace un minuto
    cargar().then(function () { evitar = puntosAEvitar(); return valhalla(d, h, null, 0); }).then(function (normal) {
      var n = normal[0], afN = afectaciones(n.line, 35);
      var graves = afN.filter(function (a) { return a.evitar; });
      L.polyline(n.line, { color: '#7a8691', weight: 5, opacity: 0.8, dashArray: graves.length ? '6 8' : null }).addTo(capaRuta);
      var r1 = el('div', { cls: 'res' });
      r1.appendChild(el('h3', { text: 'Ruta más rápida: ' + n.km.toFixed(1) + ' km, ' + n.min + ' min' }));
      if (afN.length) { r1.appendChild(el('p', { cls: graves.length ? 'warn' : '', text: 'Pasa cerca de:' })); r1.appendChild(listaAfect(afN)); }
      else r1.appendChild(el('p', { cls: 'ok', text: 'No pasa por ninguna novedad registrada.' }));
      box.appendChild(r1);
      if (!graves.length || !evitar.length) {
        map.fitBounds(L.latLngBounds(n.line), { padding: [30, 30] });
        r1.appendChild(el('div', { cls: 'links' }, [el('a', { text: 'Abrir en Google Maps', attrs: { href: enlaceGoogle(n.line, d, h), target: '_blank', rel: 'noopener' } })]));
        return;
      }
      return valhalla(d, h, evitar, 0).then(function (alt) {
        var a = alt[0], afA = afectaciones(a.line, 35), gravesA = afA.filter(function (x) { return x.evitar; });
        L.polyline(a.line, { color: '#fff', weight: 9, opacity: 0.9 }).addTo(capaRuta);
        L.polyline(a.line, { color: '#1d6fb8', weight: 6 }).addTo(capaRuta);
        map.fitBounds(L.latLngBounds(a.line.concat(n.line)), { padding: [30, 30] });
        var r2 = el('div', { cls: 'res' });
        r2.appendChild(el('h3', { text: 'Ruta que evita el agua (azul): ' + a.km.toFixed(1) + ' km, ' + a.min + ' min' }));
        var extra = a.min - n.min;
        r2.appendChild(el('p', { text: extra > 0 ? 'Son ' + extra + ' min más que la ruta más rápida.' : 'Toma más o menos lo mismo que la ruta más rápida.' }));
        if (gravesA.length) { r2.appendChild(el('p', { cls: 'warn', text: 'No encontré cómo esquivar todo. Igual pasa cerca de:' })); r2.appendChild(listaAfect(gravesA)); }
        else r2.appendChild(el('p', { cls: 'ok', text: 'Esquiva los puntos donde no se puede pasar o solo pasan carros altos.' }));
        r2.appendChild(el('div', { cls: 'links' }, [el('a', { text: 'Abrir en Google Maps', attrs: { href: enlaceGoogle(a.line, d, h), target: '_blank', rel: 'noopener' } })]));
        r2.appendChild(el('p', { cls: 'note', text: 'Google Maps sigue la ruta azul por puntos intermedios; revisa que no te devuelva a la calle inundada.' }));
        box.insertBefore(r2, r1);
      }).catch(function () {
        box.appendChild(el('p', { cls: 'warn', text: 'No encontré una ruta que esquive todas las calles inundadas. Puede que la zona esté aislada.' }));
        map.fitBounds(L.latLngBounds(n.line), { padding: [30, 30] });
      });
    }).catch(function () {
      box.appendChild(el('p', { cls: 'warn', text: 'No pude calcular la ruta ahora. El servicio gratuito de rutas puede estar ocupado; intenta en un momento.' }));
    }).then(function () { btn.disabled = false; btn.textContent = 'Buscar ruta sin agua'; });
  });

  // ---------- reportar ----------
  var rep = { a: null, b: null, line: null, esperandoFin: false };
  function limpiarRep() {
    capaRep.clearLayers(); rep = { a: null, b: null, line: null, esperandoFin: false };
    $('btnFin').disabled = true; $('btnFin').classList.remove('on'); $('repMsg').textContent = '';
    $('paso1').classList.remove('muted'); $('paso2').classList.add('muted');
  }
  function dibujarRep() {
    capaRep.clearLayers();
    var nivel = (document.querySelector('input[name=nivel]:checked') || {}).value || 'intransitable';
    var c = NIVEL[nivel].color;
    if (rep.line) { L.polyline(rep.line, { color: '#fff', weight: 10 }).addTo(capaRep); L.polyline(rep.line, { color: c, weight: 6 }).addTo(capaRep); }
    if (rep.a) L.circleMarker(rep.a, { radius: 9, color: '#111', weight: 2, fillColor: c, fillOpacity: 1 }).addTo(capaRep);
    if (rep.b) L.circleMarker(rep.b, { radius: 7, color: '#111', weight: 2, fillColor: c, fillOpacity: 1 }).addTo(capaRep);
  }
  document.querySelectorAll('input[name=nivel]').forEach(function (r) { r.addEventListener('change', dibujarRep); });
  $('btnLimpiar').addEventListener('click', limpiarRep);
  $('btnFin').addEventListener('click', function () { rep.esperandoFin = true; $('btnFin').classList.add('on'); $('repMsg').textContent = 'Ahora toca en el mapa dónde termina el tramo.'; });
  function tramoPorCalle(a, b) {
    return valhalla(a, b, null, 0).then(function (r) {
      var line = r[0].line;
      if (r[0].km > 3) throw new Error('largo');
      return line;
    }).catch(function () { return [a, b]; });
  }
  if ($('autor')) $('autor').value = store('vias_nombre') || '';
  $('form').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('repMsg');
    if (!rep.a) { msg.textContent = 'Primero toca en el mapa dónde está el agua.'; return; }
    var nivel = (document.querySelector('input[name=nivel]:checked') || {}).value;
    var geom = rep.line && rep.line.length > 1
      ? { type: 'LineString', coordinates: rep.line.slice(0, 400).map(function (p) { return [+p[1].toFixed(6), +p[0].toFixed(6)]; }) }
      : { type: 'Point', coordinates: [+rep.a[1].toFixed(6), +rep.a[0].toFixed(6)] };
    var autor = $('autor').value.trim(); store('vias_nombre', autor);
    var btn = $('btnEnviar'); btn.disabled = true; msg.textContent = 'Publicando…';
    sbRpc('reportar', { p_nivel: nivel, p_via: $('via').value.trim(), p_detalle: $('detalle').value.trim(), p_autor: autor, p_geom: geom, p_horas: +$('horas').value })
      .then(function () {
        limpiarRep(); $('form').reset(); $('autor').value = autor;
        msg.textContent = 'Listo, tu reporte ya se ve en el mapa. Gracias.'; return cargar();
      }).catch(function (err) { msg.textContent = 'No se pudo publicar: ' + err.message; })
      .then(function () { btn.disabled = false; });
  });

  map.on('click', function (e) {
    var ll = [e.latlng.lat, e.latlng.lng];
    if (modo === 'pick-desde' || modo === 'pick-hasta') {
      var cual = modo.slice(5); fijar(cual, ll, 'Punto en el mapa');
      nombreDe(ll).then(function (n) { if (n && lugares[cual] && lugares[cual].ll === ll) { lugares[cual].nombre = n; $(cual).value = n; } });
      modo = null; $('map').style.cursor = '';
      document.querySelectorAll('[data-pick]').forEach(function (x) { x.classList.remove('on'); });
      return;
    }
    if (modo !== 'rep') return;
    if (rep.esperandoFin && rep.a) {
      rep.b = ll; rep.esperandoFin = false; $('btnFin').classList.remove('on'); $('repMsg').textContent = 'Ajustando el tramo a la calle…';
      dibujarRep();
      tramoPorCalle(rep.a, rep.b).then(function (line) { rep.line = line; dibujarRep(); $('repMsg').textContent = 'Revisa que la línea siga la calle correcta. Si no, empieza de nuevo.'; });
      return;
    }
    rep.a = ll; rep.b = null; rep.line = null; dibujarRep();
    $('btnFin').disabled = false; $('paso1').classList.add('muted'); $('paso2').classList.remove('muted');
    $('repMsg').textContent = '';
    if (!$('via').value) nombreDe(ll).then(function (n) { if (n && !$('via').value) $('via').value = n; });
  });

  cargar();
  setInterval(cargar, 60000);
  window.__vias = { decodePolyline6: decodePolyline6, muestrear: muestrear, distALinea: distALinea };
})();
