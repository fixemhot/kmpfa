/* 펫동행 지도: 카카오맵 우선, 안 되면 OpenStreetMap(Leaflet)으로.
   request.html 은 Leaflet 문법(L.map, L.marker ...)을 그대로 쓰고,
   카카오맵이 뜨면 여기서 같은 이름의 작은 대체 객체(window.L)를 만들어 준다.
   지도가 준비되면 window 에 'pdhmap' 이벤트를 보낸다. */
(function(){
  'use strict';
  var KAKAO_KEY = '9203602d9c905b391dcfcb4cb11b1d0f'; // JavaScript 키(공개용). 등록 도메인: https://kmpfa.or.kr
  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var done = false;
  function ready(kind){ if (done) return; done = true; window.PDH_MAP_KIND = kind; try { window.dispatchEvent(new Event('pdhmap')); } catch(e){} }

  function css(t){ var s=document.createElement('style'); s.textContent=t; document.head.appendChild(s); }
  function loadScript(src, ok, bad){ var s=document.createElement('script'); s.src=src; s.async=true; s.onload=ok; s.onerror=bad; document.head.appendChild(s); }

  /* ---------- 대체 지도: OpenStreetMap ---------- */
  var fell = false;
  function useLeaflet(){
    if (done || fell) return; fell = true;
    var l=document.createElement('link'); l.rel='stylesheet'; l.href='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l);
    loadScript('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', function(){ if (window.L) ready('osm'); }, function(){});
  }

  /* ---------- 카카오맵을 Leaflet 문법으로 ---------- */
  // Leaflet 확대 단계(zoom) ↔ 카카오 레벨: level ≈ 20 - zoom
  function lv(z){ return Math.max(1, Math.min(14, 20 - z)); }
  function makeL(K){
    css('.kw{position:relative}.kw .ktip{position:absolute;left:50%;bottom:100%;transform:translate(-50%,-4px);background:#fff;color:#2A2A2A;border:1px solid #CFC6B5;border-radius:6px;padding:2px 7px;font:500 12px "Noto Sans KR","Malgun Gothic",sans-serif;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.25);display:none;pointer-events:none}.kw:hover .ktip,.kw.tip .ktip,.kw .ktip.on{display:block}');
    function LL(p){ return new K.LatLng(p[0], p[1]); }

    function Marker(pos, o){
      o = o || {}; this.pos = pos; this.icon = o.icon || { html:'<div class="mk"></div>', iconSize:[26,26], iconAnchor:[13,13] };
      this.z = 10 + (o.zIndexOffset||0)/10; this.tip = null; this.ov = null; this.map = null;
    }
    Marker.prototype._build = function(){
      var ic=this.icon, w=document.createElement('div');
      w.className='kw'; w.style.width=ic.iconSize[0]+'px'; w.style.height=ic.iconSize[1]+'px';
      w.innerHTML = ic.html;
      if (this.tip){
        var t=document.createElement('span'); t.className='ktip'+(this.tip.permanent?' on':''); t.innerHTML=this.tip.text; w.appendChild(t);
        if (!this.tip.permanent) w.addEventListener('click', function(){ w.classList.toggle('tip'); });
      }
      this.el = w;
      this.ov = new K.CustomOverlay({ position:LL(this.pos), content:w, xAnchor:ic.iconAnchor[0]/ic.iconSize[0], yAnchor:ic.iconAnchor[1]/ic.iconSize[1], zIndex:this.z, clickable:true });
    };
    Marker.prototype.addTo = function(t){ t._add(this); return this; };
    Marker.prototype._show = function(m){ if (!this.ov) this._build(); this.map=m; this.ov.setMap(m ? m.k : null); };
    Marker.prototype.bindTooltip = function(text, o){ this.tip = { text:String(text), permanent:!!(o&&o.permanent) }; if (this.ov){ var m=this.map; this.ov.setMap(null); this.ov=null; this._show(m); } return this; };
    Marker.prototype.setLatLng = function(p){ this.pos=p; if (this.ov) this.ov.setPosition(LL(p)); return this; };
    Marker.prototype.remove = function(){ if (this.ov) this.ov.setMap(null); this.map=null; return this; };

    function Group(){ this.items=[]; this.map=null; }
    Group.prototype._add = function(mk){ this.items.push(mk); if (this.map) mk._show(this.map); };
    Group.prototype.addTo = function(m){ var g=this; g.map=m; g.items.forEach(function(x){ x._show(m); }); return g; };
    Group.prototype.remove = function(){ this.items.forEach(function(x){ x.remove(); }); this.map=null; return this; };

    function Map(box, o){
      this.k = new K.Map(box, { center:new K.LatLng(37.5, 127.0), level:8, scrollwheel: !(o && o.scrollWheelZoom===false) });
      this.k.addControl(new K.ZoomControl(), K.ControlPosition.RIGHT);
    }
    Map.prototype._add = function(mk){ mk._show(this); };
    Map.prototype.invalidateSize = function(){ this.k.relayout(); return this; };
    Map.prototype.setView = function(p, z){ this.k.setLevel(lv(z)); this.k.setCenter(LL(p)); return this; };
    Map.prototype.fitBounds = function(pts, o){
      var b=new K.LatLngBounds(); pts.forEach(function(p){ b.extend(LL(p)); });
      var pad = (o && o.padding) ? o.padding[0] : 30;
      this.k.setBounds(b, pad, pad, pad, pad);
      if (o && o.maxZoom!=null && this.k.getLevel() < lv(o.maxZoom)) this.k.setLevel(lv(o.maxZoom));
      if (pts.length===1) this.k.setCenter(LL(pts[0]));
      return this;
    };
    Map.prototype.on = function(ev, fn){ K.event.addListener(this.k, ev, fn); return this; };

    return {
      kakao: true,
      map: function(box, o){ return new Map(box, o); },
      tileLayer: function(){ return { addTo:function(){ return this; } }; }, // 카카오는 자체 지도 그림을 쓴다
      layerGroup: function(){ return new Group(); },
      marker: function(p, o){ return new Marker(p, o); },
      divIcon: function(o){ return o; }
    };
  }

  // 카카오 키는 kmpfa.or.kr 에만 등록되어 있으므로, 시험용 로컬 주소에서는 바로 대체 지도를 쓴다.
  if (LOCAL || window.PDH_FORCE_OSM){ useLeaflet(); return; }
  var timer = setTimeout(useLeaflet, 6000);
  loadScript('https://dapi.kakao.com/v2/maps/sdk.js?appkey='+KAKAO_KEY+'&autoload=false', function(){
    if (!(window.kakao && kakao.maps && kakao.maps.load)){ clearTimeout(timer); useLeaflet(); return; }
    kakao.maps.load(function(){
      if (done || fell) return;
      clearTimeout(timer);
      try { window.L = makeL(kakao.maps); ready('kakao'); } catch(e){ useLeaflet(); }
    });
  }, function(){ clearTimeout(timer); useLeaflet(); });
})();
