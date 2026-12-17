// 펫동행: 주소 검색 (카카오 우편번호 서비스, 키 없이 무료)
// PDH_ADDR.attach('입력칸 id') 하면 [주소 검색] 단추와 상세 주소 칸이 붙습니다.
// PDH_ADDR.value(id) = "도로명 주소 상세 주소", PDH_ADDR.area(id) = "서울 송파구" 같은 지역 이름 (call-areas.js 형식, 모르면 '').
(function(){
  'use strict';
  var SRC = 'https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
  var SIDO = {'서울특별시':'서울','서울':'서울','경기도':'경기','경기':'경기','인천광역시':'인천','인천':'인천','부산광역시':'부산','대구광역시':'대구','광주광역시':'광주','대전광역시':'대전','울산광역시':'울산','세종특별자치시':'세종','강원특별자치도':'강원','강원도':'강원','충청북도':'충북','충청남도':'충남','전북특별자치도':'전북','전라북도':'전북','전라남도':'전남','경상북도':'경북','경상남도':'경남','제주특별자치도':'제주'};
  var loading = null, picked = {};
  function load(){
    if (window.daum && window.daum.Postcode) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise(function(res, rej){
      var s = document.createElement('script'); s.src = SRC; s.async = true;
      s.onload = function(){ res(); }; s.onerror = function(){ loading = null; rej(); };
      document.head.appendChild(s);
    });
    return loading;
  }
  var css = document.createElement('style');
  css.textContent = '.adrow{display:flex;gap:6px}.adrow input{flex:1;min-width:0}.adrow .btn{flex:none;white-space:nowrap}'+
    '.adlayer{position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center}'+
    '.adlayer .box{background:#fff;width:100%;max-width:560px;height:82vh;border-radius:14px 14px 0 0;display:flex;flex-direction:column;overflow:hidden}'+
    '.adlayer .hd{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #E2DCD0;font-weight:700}'+
    '.adlayer .hd button{border:0;background:none;font-size:1rem;cursor:pointer;padding:4px 8px}'+
    '.adlayer .bd{flex:1;min-height:0}.addetail{margin-top:6px}'+
    '@media (min-width:700px){.adlayer{align-items:center}.adlayer .box{border-radius:14px;height:560px}}';
  document.head.appendChild(css);
  function close(layer){ if (layer && layer.parentNode) layer.parentNode.removeChild(layer); }
  function open(id){
    var input = document.getElementById(id), msg = document.getElementById(id+'-admsg');
    load().then(function(){
      var layer = document.createElement('div'); layer.className = 'adlayer';
      layer.innerHTML = '<div class="box" role="dialog" aria-label="주소 검색"><div class="hd"><span>주소 검색</span><button type="button" aria-label="닫기">닫기</button></div><div class="bd"></div></div>';
      document.body.appendChild(layer);
      layer.querySelector('.hd button').addEventListener('click', function(){ close(layer); });
      layer.addEventListener('click', function(ev){ if (ev.target === layer) close(layer); });
      new window.daum.Postcode({
        width: '100%', height: '100%',
        oncomplete: function(d){
          var road = d.roadAddress || d.jibunAddress || d.address || '';
          var extra = [d.bname, d.buildingName].filter(function(x){ return x && !/^\s*$/.test(x); }).join(', ');
          input.value = road + (extra ? ' (' + extra + ')' : '');
          var sido = SIDO[d.sido] || String(d.sido||'').slice(0,2), gu = String(d.sigungu||'').split(' ')[0];
          picked[id] = { road: input.value, zone: d.zonecode, area: sido && gu ? sido + ' ' + gu : (sido === '세종' ? '세종' : '') };
          close(layer);
          var det = document.getElementById(id+'-detail'); det.hidden = false; det.focus();
          if (msg) msg.textContent = '';
          input.dispatchEvent(new Event('change', {bubbles:true}));
        }
      }).embed(layer.querySelector('.bd'));
    }).catch(function(){ if (msg) msg.textContent = '주소 검색을 불러오지 못했습니다. 주소를 직접 적어 주세요.'; input.readOnly = false; input.focus(); });
  }
  function attach(id, opt){
    var input = document.getElementById(id); if (!input || input.getAttribute('data-ad')) return;
    opt = opt || {};
    input.setAttribute('data-ad', '1');
    input.placeholder = '주소 검색을 눌러 주세요';
    input.readOnly = true;
    var row = document.createElement('div'); row.className = 'adrow';
    input.parentNode.insertBefore(row, input); row.appendChild(input);
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm'; b.textContent = '주소 검색'; row.appendChild(b);
    var det = document.createElement('input'); det.type = 'text'; det.id = id+'-detail'; det.className = 'addetail'; det.maxLength = 60;
    det.placeholder = opt.detail || '상세 주소 (동·호수)'; det.autocomplete = 'address-line2'; det.hidden = true;
    det.setAttribute('aria-label', '상세 주소');
    row.parentNode.insertBefore(det, row.nextSibling);
    var m = document.createElement('span'); m.className = 'hint'; m.id = id+'-admsg'; m.setAttribute('role','status');
    det.parentNode.insertBefore(m, det.nextSibling);
    b.addEventListener('click', function(){ open(id); });
    input.addEventListener('click', function(){ if (input.readOnly) open(id); });
  }
  function value(id){
    var i = document.getElementById(id), d = document.getElementById(id+'-detail');
    var v = (i ? i.value.trim() : ''), dv = (d && !d.hidden ? d.value.trim() : '');
    return (v + (dv ? ' ' + dv : '')).trim();
  }
  function set(id, v){
    var i = document.getElementById(id), d = document.getElementById(id+'-detail');
    if (i) i.value = v || ''; if (d){ d.value = ''; d.hidden = true; } delete picked[id];
  }
  function area(id){ return picked[id] ? picked[id].area : ''; }
  window.PDH_ADDR = { attach: attach, value: value, area: area, set: set, load: load };
})();
