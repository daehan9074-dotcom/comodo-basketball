/* =========================================================
 *  투표 화면 (0.10.0) — '나의 농구팀' 앱과 코모도 참석자 페이지가 같은 파일을 쓴다.
 *  화면만 맡고, 규칙(권한·개수·익명·중복)은 서버가 검사한다. 고치면 코모도 참석자 폴더의 vote.js 에도 복사한다.
 *
 *  const V = VoteUI(host)   V.html() → 화면 HTML(Promise) · V.reset() 목록으로 · V.back() 뒤로(처리했으면 true) · V.goto(id)
 *  host = { scope() 팀이 바뀌면 처음부터 다시, list() 투표 목록, canMake(), me() 투표하는 사람(없으면 ''), needMe() 이름 입력칸으로,
 *           members() [{id,name}], top() 맨 위에 붙일 HTML, render() 다시 그리기, toast(글, 종류), esc,
 *           (선택) bossOnly '관리자만' 같은 문구, others() 있으면 후보에 이름 추가 가능(입력할 때 제안할 이름들, 저장할 때 extra:[이름]), allText '전체 회원' 대신 쓸 말, noEnd 마감 없는 투표 허용(기본이 '마감 없음', 저장할 때 free:true), imgMax 사진 글자 수 한도, src(사진) 실제 그림 주소(아직이면 ''), scrollTop(), busy(켬),
 *           save(투표, 초기화), vote(투표id, 항목id, 켬), item(투표id, 항목), delItem(투표id, 항목id), close(id), del(id) }
 * ========================================================= */
(function () {
  'use strict';
  const LAYS = [[1, '크게'], [2, '2열'], [3, '3열']], NOLIMIT = 99, WD = '일월화수목금토';
  const pad = (n) => String(n).padStart(2, '0');
  const isUrl = (s) => /^https?:\/\/[^\s"'<>]+$/i.test(s);
  function endText(s) {
    const m = /^(\d+)-(\d+)-(\d+)T(\d+:\d+)/.exec(s || ''); if (!m) return '';
    return (+m[2]) + '/' + (+m[3]) + '(' + WD[new Date(+m[1], +m[2] - 1, +m[3]).getDay()] + ') ' + m[4];
  }
  const endLine = (p) => (p.end ? '마감 ' + endText(p.end) : '마감 없음');
  function defEnd() { // 다가오는 일요일 밤 10시 (하루도 안 남았으면 그다음 주)
    const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); d.setHours(22, 0, 0, 0);
    if (d - Date.now() < 86400e3) d.setDate(d.getDate() + 7);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T22:00';
  }
  /* 고른 사진을 긴 쪽 900픽셀 이하의 JPEG 로 줄인다 (서버에 보낼 수 있는 크기까지) */
  function shrink(file, limit) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('사진을 읽지 못했습니다. 다른 사진을 골라 주세요')); };
      im.onload = () => {
        URL.revokeObjectURL(url);
        let side = 900, q = 0.82, out = '';
        for (let i = 0; i < 12; i++) {
          const k = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
          const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
          out = c.toDataURL('image/jpeg', q);
          if (out.length < limit) break;
          side = Math.round(side * 0.82); q = Math.max(0.6, q - 0.05);
        }
        res(out);
      };
      im.src = url;
    });
  }

  window.VoteUI = function (host) {
    const esc = host.esc;
    let polls = [], scope = null, busy = false;
    const fresh = () => ({ view: 'list', cur: '', q: '', adding: false, tN: '', lay: 0, d: null, f: {}, ov: '', zoom: '' });
    let V = fresh();
    const poll = () => polls.find((p) => p.id === V.cur);
    const itemOf = (p, id) => (p ? p.items.find((o) => o.id === id) : null);
    const mine = (p, o) => p.mine.includes(o.id);
    const topN = (p) => Math.max(0, ...p.items.map((o) => o.n));
    const pct = (p, o) => (p.count ? Math.round(o.n / p.count * 100) : 0);
    const sorted = (p) => p.items.map((o, i) => [o, i]).sort((a, b) => b[0].n - a[0].n || a[1] - b[1]).map((x) => x[0]);
    const who = (o) => esc((o.who || []).join(', ')) || '아직 없음';
    const maxText = (n) => (n === 1 ? '1개 선택' : n === NOLIMIT ? '개수 제한 없음' : '최대 ' + n + '개');
    const canAdd = (p) => !p.closed && (p.add || p.canEdit);

    /* ---------- 목록 ---------- */
    const tags = (p) => '<div class="vt-hd"><span class="chip' + (p.closed ? ' gray' : '') + '">' + (p.closed ? '마감' : '진행 중') + '</span><span class="chip gray">' + (p.anon ? '익명' : '이름 공개') + '</span><span class="chip gray">' + maxText(p.max) + '</span>' +
      (p.add ? '<span class="chip orange">회원도 항목 추가</span>' : '') + (p.again && !p.closed ? '<span class="chip warn">다시 투표</span>' : '') + '</div>';
    function listHtml() {
      return (host.canMake() ? '<button class="btn block vt-new" data-vt="new">+ 투표 만들기</button>' : '') +
        (polls.length ? polls.map((p) => {
          const mx = topN(p), first = sorted(p)[0], tie = mx && p.items.filter((o) => o.n === mx).length > 1;
          return '<button class="card vt-card" data-vt="open" data-id="' + esc(p.id) + '">' + tags(p) + '<div class="vt-t">' + esc(p.title) + '</div>' +
            (mx ? '<div class="vt-top"><span class="vt-1st">' + (tie ? '공동 1위' : '1위') + '</span><b>' + esc(first.name) + '</b><span class="vt-r">' + mx + '표</span></div>' : '') +
            '<div class="vt-m">' + p.count + '명 참여 · ' + (p.closed ? esc(endText(p.end)) + ' 마감' : esc(endLine(p)) + (!host.me() ? '' : p.mine.length || p.hid ? ' · <b>투표함 ✓</b>' : ' · <b class="vt-no">아직 투표 안 함</b>')) + '</div></button>';
        }).join('') : '<div class="card"><p class="empty">아직 투표가 없습니다.' + (host.canMake() ? ' 위 버튼으로 첫 투표를 만들어 보세요.' : '') + '</p></div>');
    }

    /* ---------- 투표 하나 ---------- */
    function myLine(p) {
      if (p.hid) return '<div class="vt-my">이 이름으로 <b>이미 투표했습니다.</b> 익명 투표라서 투표한 기기에서만 내 선택이 보입니다. 여기서 다시 고르면 전 선택은 지워집니다.</div>';
      const m = p.items.filter((o) => mine(p, o)), left = p.max - m.length;
      return '<div class="vt-my">내 선택 <b>' + m.length + (p.max === NOLIMIT ? '개' : ' / ' + p.max + '개') + '</b>' + (m.length ? ' · ' + esc(m.map((o) => o.name).join(', ')) : '') +
        (p.max !== NOLIMIT && left > 0 ? ' <span class="muted">(' + left + '개 더 고를 수 있어요)</span>' : '') + '</div>';
    }
    const edMark = (o) => (o.edited ? ' <span class="chip gray">수정됨</span>' : '');
    const recMark = (o) => (o.rec ? '<span class="vt-rec">' + esc(o.by) + ' 추천</span>' : '');
    const txRow = (p, o, mx) => '<div class="vt-tw"><button class="vt-rk tx' + (mine(p, o) ? ' on' : '') + '" data-vt="vote" data-id="' + esc(o.id) + '"' + (p.closed ? ' disabled' : '') + ' aria-pressed="' + mine(p, o) + '"><span class="bar" style="width:' + pct(p, o) + '%"></span><span class="ck">' + (mine(p, o) ? '✓' : '') + '</span>' +
      '<span class="bd"><span class="nm">' + esc(o.name) + '</span>' + recMark(o) + edMark(o) + (p.anon ? '' : '<span class="who">' + who(o) + '</span>') + '</span><span class="n">' + (mx && o.n === mx ? '<span class="vt-1st">1위</span> ' : '') + o.n + '표</span></button>' +
      (o.canEdit ? '<button class="vt-x" data-vt="edOpt" data-id="' + esc(o.id) + '" aria-label="' + esc(o.name) + ' 수정">수정</button>' : o.canDelete ? '<button class="vt-x" data-vt="delOpt" data-id="' + esc(o.id) + '" aria-label="' + esc(o.name) + ' 지우기">지우기</button>' : '') + '</div>';
    const pic = (img0, name) => { const img = host.src ? host.src(img0) : img0; return img0 && !img ? '<span data-vt-src="' + esc(img0) + '" data-alt="' + esc(name) + '">사진 불러오는 중</span>' : (img ? '<img src="' + esc(img) + '" alt="' + esc(name) + '" loading="lazy">' : '이미지 없음'); };
    const voteBtn = (p, o, long) => (p.closed ? '' : '<button class="btn block' + (mine(p, o) ? '' : ' line') + '" data-vt="vote" data-id="' + esc(o.id) + '">' + (mine(p, o) ? (long ? '✓ 선택함 (누르면 취소)' : '✓ 선택함') : (long ? '이걸로 선택' : '선택')) + '</button>');
    const linkA = (o) => (isUrl(o.link || '') ? '<a class="vt-l" href="' + esc(o.link) + '" target="_blank" rel="noopener noreferrer">상품 페이지 보기 ›</a>' : '');
    const cardHtml = (p, o, c, mx) => '<div class="vt-gd' + (mine(p, o) ? ' on' : '') + '"><button class="vt-img" data-vt="zoom" data-id="' + esc(o.id) + '" aria-label="' + esc(o.name) + ' 크게 보기">' + pic(o.img, o.name) + (mx && o.n === mx ? '<span class="vt-1st">1위</span>' : '') + '</button><div class="vt-b"><div class="vt-nr"><b class="one">' + esc(o.name) + '</b><span class="n">' + o.n + '표</span></div>' +
      (c < 3 && o.desc ? '<p class="muted one">' + esc(o.desc) + '</p>' : '') + (c === 1 ? linkA(o) : '') + '<div class="vt-mt"><i style="width:' + pct(p, o) + '%"></i></div>' + (c < 3 ? '<p class="muted one">' + (p.anon ? pct(p, o) + '%' : who(o)) + '</p>' : '') + voteBtn(p, o, c === 1) + '</div></div>';
    const candsHtml = (p) => p.items.filter((o) => o.name.includes(V.q.trim())).map((o) => '<button data-vt="vote" data-id="' + esc(o.id) + '" class="' + (mine(p, o) ? 'on' : '') + '" aria-pressed="' + mine(p, o) + '">' + (mine(p, o) ? '✓ ' : '') + esc(o.name) + '</button>').join('') || '<p class="empty">찾는 이름이 없습니다.</p>';
    const inp = (k, v, max, ph, extra) => '<input class="in" data-vk="' + k + '" maxlength="' + max + '" placeholder="' + esc(ph || '') + '" value="' + esc(v || '') + '"' + (extra || '') + '>';
    /* 사진 항목 올리기·고치기 칸 (값은 V.f 에 둔다 → 화면을 다시 그려도 입력한 것이 남는다) */
    const itemFields = (photo) => '<label class="f">이름 *</label>' + inp('f.name', V.f.name, 40, photo ? '예: 후드 집업' : '예: 바지') + (photo ? '<label class="f">설명</label>' + inp('f.desc', V.f.desc, 100, '가격, 색상 등') + '<label class="f">상품 페이지 주소</label>' + inp('f.link', V.f.link, 500, 'https://', ' inputmode="url"') +
      '<label class="f">사진</label><div class="vt-img vt-pv">' + pic(V.f.img, V.f.name) + '</div><div class="row vt-g8"><label class="btn line sm">' + (V.f.img ? '사진 바꾸기' : '사진 고르기') + '<input type="file" accept="image/*" data-vt-file hidden></label>' + (V.f.img ? '<button class="btn gray sm" data-vt="picNo">사진 빼기</button>' : '') + '</div>' : '');
    function pollHtml(p) {
      const mx = topN(p);
      let h = '<button class="vt-bk" data-vt="list">‹ 투표 목록</button><div class="card">' + tags(p) + '<div class="vt-t">' + esc(p.title) + '</div><div class="vt-m">' + p.count + '명 참여 · ' + esc(endLine(p)) + '</div>' +
        (p.again && !p.closed ? '<p class="muted vt-g8">설정이 바뀌어 처음부터 다시 투표합니다. 전에 투표한 분도 다시 골라 주세요.</p>' : '') + (p.closed || !host.me() ? '' : myLine(p)) + '</div>';
      if (p.type === 'player') {
        const r = sorted(p).filter((o) => o.n);
        h += '<div class="card"><h2>' + (p.closed ? '최종 순위' : '현재 순위') + '</h2>' + (r.length ? r.map((o) => {
          const k = 1 + p.items.filter((x) => x.n > o.n).length;
          return '<div class="vt-rk' + (mine(p, o) ? ' on' : '') + '"><span class="bar" style="width:' + pct(p, o) + '%"></span><span class="no' + (k === 1 ? ' w' : '') + '">' + k + '위</span><span class="bd"><span class="nm">' + esc(o.name) + '</span>' + (p.anon ? '' : '<span class="who">' + who(o) + '</span>') + '</span><span class="n">' + o.n + '표</span></div>';
        }).join('') : '<p class="empty">아직 표가 없습니다.</p>') + '</div>';
        if (!p.closed) h += '<div class="card"><h2>누구를 뽑을까요?</h2>' + inp('q', V.q, 20, '이름 찾기') + '<div class="vt-cd" data-vt-cands>' + candsHtml(p) + '</div><p class="muted vt-g8">누르면 바로 투표됩니다. 마감 전에는 바꿀 수 있습니다.</p></div>';
      } else if (p.type === 'text') {
        h += '<div class="card"><h2>' + (p.closed ? '투표 결과' : '항목을 눌러 투표하세요') + '</h2>' + (sorted(p).map((o) => txRow(p, o, mx)).join('') || '<p class="empty">아직 항목이 없습니다.</p>') +
          (canAdd(p) ? '<label class="f">' + (p.canEdit ? '항목 추가' : '더 좋은 아이디어가 있나요?') + '</label><div class="row"><span class="grow">' + inp('tN', V.tN, 40, '예: 바지') + '</span><button class="btn" data-vt="txAdd">추가</button></div>' : p.closed ? '' : '<p class="muted vt-g12">이 투표는 대표가 올린 항목 중에서만 고를 수 있습니다.</p>') + '</div>';
      } else {
        const c = V.lay || p.lay || 2;
        h += p.items.length ? '<div class="vt-lay">배열<div class="vt-opt">' + LAYS.map((x) => '<button data-vt="lay" data-v="' + x[0] + '" class="' + (c === x[0] ? 'on' : '') + '">' + x[1] + '</button>').join('') + '</div></div><div class="vt-gds c' + c + '">' + sorted(p).map((o) => cardHtml(p, o, c, mx)).join('') + '</div><p class="muted vt-g8">사진을 누르면 크게 보고 상품 페이지로 갈 수 있습니다.</p>' : '<div class="card"><p class="empty">아직 항목이 없습니다.' + (canAdd(p) ? ' 아래에서 첫 항목을 올려 주세요.' : '') + '</p></div>';
        if (canAdd(p)) h += '<div class="card vt-g16">' + (V.adding ? itemFields(true) + '<div class="row vt-g12"><button class="btn gray grow" data-vt="addNo">취소</button><button class="btn grow" data-vt="addOk">올리기</button></div>' : '<button class="btn line block" data-vt="add">+ 항목 올리기 (사진·링크)</button>') + '</div>';
      }
      if (p.canEdit) h += '<button class="btn line block vt-g16" data-vt="edPoll">' + (p.closed ? (host.noEnd ? '다시 열기 (설정 수정)' : '마감 시간 바꿔 다시 열기') : '투표 설정 수정') + '</button>';
      if (p.canDelete) h += '<div class="row vt-g8">' + (p.canEdit && !p.closed ? '<button class="btn gray grow" data-vt="close">지금 마감</button>' : '') + '<button class="btn danger grow" data-vt="del">투표 지우기</button></div>';
      return h;
    }

    /* ---------- 만들기·설정 수정 ---------- */
    /* 후보에 이름 추가 (host.others 가 있을 때만) */
    const nmKey = (s) => s.replace(/\s+/g, '').toLowerCase();
    const extraHtml = (d) => (!host.others ? '' : '<label class="f">이름 추가 (선택)</label><div class="row"><span class="grow">' + inp('d.nm', d.nm, 20, '예: 게스트 이름', ' list="vtOthers" autocomplete="off"') + '</span><button class="btn" data-vt="nmAdd">추가</button></div><datalist id="vtOthers">' + host.others().map((n) => '<option value="' + esc(n) + '"></option>').join('') + '</datalist>' +
      (d.extra.length ? '<div class="vt-cd">' + d.extra.map((n, i) => '<button class="on" data-vt="nmDel" data-i="' + i + '" aria-label="' + esc(n) + ' 빼기">' + esc(n) + ' ✕</button>').join('') + '</div>' : ''));
    function addName() { // 적어 둔 이름을 후보에 넣는다. 넣을 수 없으면 이유를 돌려준다
      const d = V.d, n = (d.nm || '').trim(); if (!host.others || !n) return '';
      const m = host.members().find((x) => nmKey(x.name) === nmKey(n));
      if (m && d.who === 'pick') { if (!d.pick.includes(m.id)) d.pick = d.pick.concat(m.id); }
      else if (m || d.extra.some((x) => nmKey(x) === nmKey(n))) return '이미 후보에 있는 이름입니다';
      else if (d.extra.length >= 20) return '이름은 20명까지 추가할 수 있습니다';
      else d.extra = d.extra.concat(n);
      d.nm = ''; return '';
    }
    // 이미 만든 투표의 후보 중 기본 명단에 없는 사람 = 추가한 이름
    const extraOf = (p) => { if (!host.others || p.type !== 'player') return []; const m = host.members().map((x) => x.id); return p.items.map((o) => o.id).filter((x) => !m.includes(x)); };
    function formHtml() {
      const d = V.d, q0 = d.id && polls.find((p) => p.id === d.id);
      const o = (k, a) => '<div class="vt-opt">' + a.map((x) => '<button data-vt="set" data-k="' + k + '" data-v="' + x[0] + '" class="' + (String(d[k]) === String(x[0]) ? 'on' : '') + '">' + x[1] + '</button>').join('') + '</div>';
      return '<button class="vt-bk" data-vt="' + (d.id ? 'formBack' : 'list') + '">‹ ' + (d.id ? '투표로 돌아가기' : '투표 목록') + '</button><div class="card"><h2>' + (d.id ? '투표 설정 수정' : '투표 만들기') + '</h2>' +
        (d.id ? '' : '<label class="f">종류</label>' + o('type', [['player', '선수 뽑기'], ['text', '글자 항목'], ['item', '사진 항목']])) +
        '<label class="f">제목 *</label>' + inp('d.title', d.title, 40, d.type === 'player' ? '예: 금주의 베스트 플레이어' : d.type === 'text' ? '예: 굿즈 제작, 무엇을 만들까요?' : '예: 새 시즌 유니폼 고르기') +
        (d.type === 'player' ? '<label class="f">후보</label>' + o('who', [['all', host.allText || '전체 회원'], ['pick', '직접 고르기']]) + (d.who === 'pick' ? '<div class="vt-cd">' + host.members().map((m) => '<button data-vt="pick" data-id="' + esc(m.id) + '" class="' + (d.pick.includes(m.id) ? 'on' : '') + '" aria-pressed="' + d.pick.includes(m.id) + '">' + esc(m.name) + '</button>').join('') + '</div><p class="muted vt-g8">' + d.pick.length + '명 골랐습니다.</p>' : '') + extraHtml(d)
          : (d.id ? '' : '<label class="f">미리 넣을 항목' + (d.type === 'item' ? ' (사진과 링크는 만든 뒤 항목마다 올립니다)' : '') + '</label>' + d.items.map((x, i) => '<div class="row vt-it"><span class="grow">' + inp('i.' + i, x, 40, '항목 ' + (i + 1)) + '</span><button class="btn gray sm" data-vt="itDel" data-i="' + i + '" aria-label="항목 ' + (i + 1) + ' 지우기">✕</button></div>').join('') + '<button class="btn line sm" data-vt="itAdd">+ 항목 칸 추가</button>') +
            '<label class="f">회원이 새 항목을 추가할 수 있나요?</label>' + o('add', [[true, '추가할 수 있음'], [false, host.bossOnly || '대표·임원만']]) + (d.type === 'text' ? '' : '<label class="f">사진 배열 (보는 사람이 바꿀 수도 있습니다)</label>' + o('lay', [[1, '크게 (1열)'], [2, '2열'], [3, '3열']]))) +
        '<label class="f">한 사람이 몇 개까지 투표하나요?</label><div class="vt-st"><div class="s"><button data-vt="mx" data-v="-1" aria-label="줄이기">−</button><b>' + (d.max === NOLIMIT ? '전부' : d.max + '개') + '</b><button data-vt="mx" data-v="1" aria-label="늘리기">+</button></div><div class="vt-opt grow"><button data-vt="mxAll" class="' + (d.max === NOLIMIT ? 'on' : '') + '">제한 없음</button></div></div>' +
        '<label class="f">누가 골랐는지</label>' + o('anon', [[true, '익명'], [false, '이름 공개']]) +
        '<label class="f">마감</label>' + (host.noEnd ? o('free', [[true, '마감 없음'], [false, '마감 정하기']]) : '') + (d.free ? '' : '<input class="in' + (host.noEnd ? ' vt-g8' : '') + '" type="datetime-local" data-vk="d.end" value="' + esc(d.end) + '">') +
        (d.id ? '<div class="vt-my">이미 한 투표는 그대로 남습니다.' + (d.type === 'player' ? ' 후보에서 뺀 사람이 받은 표만 지워집니다.' : ' 항목 이름' + (d.type === 'item' ? '과 사진' : '') + '은 투표 화면에서 항목마다 <b>수정</b>을 눌러 바꿉니다.') + '</div>' : '') +
        '<button class="btn block vt-g16" data-vt="make">' + (d.id ? '저장' : '투표 시작') + '</button>' +
        (!q0 || !q0.count ? '' : d.block ? '<div class="vt-blk"><b>이대로는 저장할 수 없습니다</b><br>' + esc(d.block) + '<br>투표를 초기화하면 바꾼 설정으로 다시 투표할 수 있습니다. 항목과 나머지 설정은 그대로 남습니다.<button class="btn danger block vt-g12" data-vt="rsAsk">투표 초기화하고 다시 시작</button></div>'
          : '<button class="btn danger block vt-g8" data-vt="rsAsk">투표 초기화하고 다시 시작</button>') + '</div>';
    }
    function newDraft() { return { type: 'player', title: '', who: 'all', pick: [], extra: [], nm: '', items: ['', ''], add: true, lay: 2, max: 1, anon: true, free: !!host.noEnd, end: defEnd() }; }
    const editDraft = (p) => ({ id: p.id, type: p.type, title: p.title, who: p.all ? 'all' : 'pick', pick: p.type === 'player' ? p.items.map((o) => o.id).filter((x) => !extraOf(p).includes(x)) : [], extra: extraOf(p), nm: '', items: [], add: p.add, lay: p.lay, max: p.max, anon: p.anon, free: !!host.noEnd && (p.closed || !p.end), end: host.noEnd && (p.closed || !p.end) ? defEnd() : p.end, block: '' });
    function changes(q0, d) { // 초기화 확인창에 보여 줄 '바뀌는 설정'
      const nm = (n) => (n === NOLIMIT ? '제한 없음' : n + '개'), c = [];
      if (q0.title !== d.title.trim()) c.push('제목: ' + d.title.trim());
      if (q0.max !== d.max) c.push('투표 개수: ' + nm(q0.max) + ' → ' + nm(d.max));
      if (q0.anon !== d.anon) c.push(q0.anon ? '익명 → 이름 공개' : '이름 공개 → 익명');
      if (q0.type !== 'player' && q0.add !== d.add) c.push('회원 항목 추가: ' + (d.add ? '허용' : '막음'));
      if (q0.type === 'item' && q0.lay !== d.lay) c.push('사진 배열: ' + d.lay + '열');
      const end = d.free ? '' : d.end; if (q0.end !== end) c.push('마감: ' + (endText(end) || '없음'));
      if (q0.type === 'player' && (q0.all !== (d.who === 'all') || (d.who !== 'all' && q0.items.map((o) => o.id).sort().join() !== d.pick.concat(d.extra).sort().join()) || extraOf(q0).sort().join() !== d.extra.slice().sort().join())) c.push('후보 변경');
      return c;
    }

    /* ---------- 위에 뜨는 창: 크게 보기 · 항목 수정 · 확인 ---------- */
    function ovHtml() {
      const p = poll();
      if (V.ov === 'ask' && V.d) {
        const q0 = polls.find((x) => x.id === V.d.id); if (!q0) return '';
        const c = changes(q0, V.d);
        return '<div class="vt-pad"><h3>투표를 초기화할까요?</h3><p class="vt-g8"><b>' + q0.count + '명이 한 투표가 모두 지워지고</b> 되돌릴 수 없습니다.</p><div class="vt-my">' + (c.length ? '<b>바뀌는 설정</b><br>' + c.map(esc).join('<br>') : '바뀌는 설정 없이 표만 지웁니다.') + '</div><div class="vt-my"><b>그대로 남는 것</b><br>' + (q0.type === 'player' ? '나머지 설정' : '항목 ' + q0.items.length + '개(이름·사진·링크), 나머지 설정') + '</div><div class="row vt-g16"><button class="btn gray grow" data-vt="ovNo">취소</button><button class="btn danger grow" data-vt="rsOk">초기화하고 시작</button></div></div>';
      }
      if (V.view !== 'poll' || !p) return '';
      const o = itemOf(p, V.zoom);
      if (V.ov === 'sure') return '<div class="vt-pad"><h3>' + esc(V.sure.title) + '</h3><p class="vt-g8">' + esc(V.sure.body) + '</p><div class="row vt-g16"><button class="btn gray grow" data-vt="ovNo">취소</button><button class="btn danger grow" data-vt="sureOk">' + esc(V.sure.ok) + '</button></div></div>';
      if (!o) return '';
      if (V.ov === 'edit') return '<div class="vt-pad"><h3>항목 수정</h3>' + itemFields(p.type === 'item') + '<p class="muted vt-g12">' + (o.n ? '이미 받은 ' + o.n + '표는 그대로 남고, 항목에 <b>수정됨</b> 표시가 붙습니다.' : '아직 받은 표가 없습니다.') + '</p><div class="row vt-g12"><button class="btn gray grow" data-vt="ovNo">취소</button><button class="btn grow" data-vt="edOk">저장</button></div><button class="btn danger block vt-g8" data-vt="delOpt" data-id="' + esc(o.id) + '">항목 지우기</button></div>';
      if (V.ov === 'zoom') return '<div class="vt-img vt-big">' + pic(o.img, o.name) + '</div><div class="vt-pad"><div class="vt-nr"><b>' + esc(o.name) + '</b>' + edMark(o) + '<span class="n">' + o.n + '표</span></div>' + (o.desc ? '<p>' + esc(o.desc) + '</p>' : '') + linkA(o) +
        '<p class="muted vt-g8">' + (p.anon ? '익명 투표 · ' + pct(p, o) + '%' : '고른 사람: ' + who(o)) + '</p><p class="muted">올린 사람: ' + esc(o.by) + '</p><div class="vt-g12">' + voteBtn(p, o, true) + '</div><div class="row vt-g8"><button class="btn gray grow" data-vt="ovNo">닫기</button>' + (o.canEdit ? '<button class="btn line grow" data-vt="edOpt" data-id="' + esc(o.id) + '">수정</button>' : o.canDelete ? '<button class="btn danger grow" data-vt="delOpt" data-id="' + esc(o.id) + '">지우기</button>' : '') + '</div></div>';
      return '';
    }
    function drawOv() {
      const h = V.ov ? ovHtml() : ''; let el = document.getElementById('vtOv');
      if (!h) { if (el) el.remove(); V.ov = ''; return; }
      if (!el) { el = document.createElement('div'); el.id = 'vtOv'; el.className = 'vt vt-ov'; document.body.appendChild(el); }
      const y = el.firstChild ? el.firstChild.scrollTop : 0;
      el.innerHTML = '<div class="vt-box" role="dialog" aria-modal="true">' + h + '</div>'; el.firstChild.scrollTop = y;
    }
    const closeOv = () => { V.ov = ''; V.zoom = ''; drawOv(); };

    async function html() {
      const s = host.scope(); if (s !== scope) { scope = s; V = fresh(); }
      polls = (await host.list()) || [];
      if (V.view === 'poll' && !poll()) V = fresh();                                // 그 사이 지워진 투표
      if (V.view === 'new' && (!host.canMake() || (V.d.id && !polls.some((p) => p.id === V.d.id)))) V = fresh();
      setTimeout(drawOv, 0);
      return '<div class="vt">' + (V.view === 'new' ? '' : host.top()) + (V.view === 'list' ? listHtml() : V.view === 'new' ? formHtml() : pollHtml(poll())) + '</div>';
    }
    const draw = async (top) => { await host.render(); if (top) { if (host.scrollTop) host.scrollTop(); else window.scrollTo(0, 0); } };
    const say = (m) => { host.toast(m, 'error'); };
    /* 서버에 보내고 다시 그린다. 두 번 눌러도 한 번만 보낸다 */
    async function send(fn, okMsg) {
      if (busy) return null; busy = true; if (host.busy) host.busy(true);
      try { const v = await fn(); if (okMsg && !(v && v.block)) host.toast(okMsg, 'success'); return v == null ? true : v; }
      catch (e) { say(e.message || '오류가 났습니다'); return null; }
      finally { busy = false; if (host.busy) host.busy(false); }
    }
    const sure = (title, body, ok, go) => { V.sure = { title, body, ok, go }; V.ov = 'sure'; drawOv(); };
    function needMe() { if (host.me()) return true; closeOv(); host.needMe(); say('이름을 먼저 입력하세요'); return false; }
    const canUp = () => (poll() && poll().canEdit) || needMe(); // 관리자는 이름 없이도 항목을 올릴 수 있다
    function itemCheck(photo) {
      if (!String(V.f.name || '').trim()) { say('이름을 입력하세요'); return false; }
      if (photo && String(V.f.link || '').trim() && !isUrl(V.f.link.trim())) { say('주소는 https:// 로 시작해야 합니다'); return false; }
      return true;
    }
    async function submit(reset) {
      const d = V.d;
      if (!d.title.trim()) return say('제목을 입력하세요');
      if (d.type === 'player') { const m = addName(); if (m) return say(m); } // 이름을 적고 '추가'를 안 눌렀어도 넣는다
      if (d.type === 'player' && d.who === 'pick' && d.pick.length + d.extra.length < 2) return say('후보를 두 명 이상 고르세요');
      const r = await send(() => host.save(Object.assign({}, d, { block: undefined }), !!reset), reset ? '초기화하고 다시 시작했습니다' : d.id ? '수정했습니다' : '투표를 시작했습니다');
      if (!r) return;
      if (r.block) { d.block = r.block; await draw(); const b = document.querySelector('.vt-blk'); if (b) b.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      V = fresh(); V.view = 'poll'; V.cur = r.id; draw(true);
    }

    const ACT = {
      list: () => { V = fresh(); draw(true); },
      open: (d) => { V = fresh(); V.view = 'poll'; V.cur = d.id; draw(true); },
      new: () => { V = fresh(); V.view = 'new'; V.d = newDraft(); draw(true); },
      edPoll: () => { const p = poll(); V.d = editDraft(p); V.view = 'new'; draw(true); },
      formBack: () => { const id = V.d.id; V = fresh(); V.view = 'poll'; V.cur = id; draw(true); },
      set: (d) => { V.d.block = ''; V.d[d.k] = d.v === 'true' ? true : d.v === 'false' ? false : d.k === 'lay' ? +d.v : d.v; draw(); },
      pick: (d) => { const a = V.d.pick; V.d.pick = a.includes(d.id) ? a.filter((x) => x !== d.id) : a.concat(d.id); draw(); },
      nmAdd: () => { const m = addName(); if (m) return say(m); V.d.block = ''; draw(); }, nmDel: (d) => { V.d.extra = V.d.extra.filter((x, i) => i !== +d.i); draw(); },
      itAdd: () => { if (V.d.items.length < 60) V.d.items.push(''); draw(); }, itDel: (d) => { V.d.items.splice(+d.i, 1); draw(); },
      mx: (d) => { const q = V.d; q.block = ''; q.max = q.max === NOLIMIT ? (+d.v < 0 ? 3 : NOLIMIT) : Math.min(20, Math.max(1, q.max + +d.v)); draw(); },
      mxAll: () => { V.d.block = ''; V.d.max = V.d.max === NOLIMIT ? 1 : NOLIMIT; draw(); },
      make: () => submit(false), rsAsk: () => { if (!V.d.title.trim()) return say('제목을 입력하세요'); V.ov = 'ask'; drawOv(); }, rsOk: async () => { await submit(true); if (V.ov === 'ask') closeOv(); },
      lay: (d) => { V.lay = +d.v; draw(); }, zoom: (d) => { V.zoom = d.id; V.ov = 'zoom'; drawOv(); }, ovNo: closeOv,
      vote: async (d) => {
        if (!needMe()) return; const p = poll(), o = itemOf(p, d.id); if (!o) return;
        const on = !mine(p, o);
        if (on && p.max !== 1 && p.max !== NOLIMIT && p.mine.length >= p.max) return say('최대 ' + p.max + '개까지 고를 수 있습니다');
        await send(() => host.vote(p.id, o.id, on), on ? '투표했습니다' : '선택을 취소했습니다'); draw();
      },
      txAdd: async () => {
        if (!canUp()) return; const n = V.tN.trim(); if (!n) return say('항목 이름을 입력하세요');
        if (await send(() => host.item(V.cur, { name: n }), "'" + n + "' 항목을 추가했습니다")) V.tN = ''; draw();
      },
      add: () => { if (!canUp()) return; V.f = {}; V.adding = true; draw(); }, addNo: () => { V.f = {}; V.adding = false; draw(); },
      addOk: async () => { if (!canUp() || !itemCheck(true)) return; if (await send(() => host.item(V.cur, V.f), '항목을 올렸습니다')) { V.f = {}; V.adding = false; } draw(); },
      edOpt: (d) => { const o = itemOf(poll(), d.id); if (!o) return; V.adding = false; V.f = { id: o.id, name: o.name, desc: o.desc, link: o.link, img: o.img }; V.zoom = o.id; V.ov = 'edit'; draw(); },
      edOk: async () => { if (!itemCheck(poll().type === 'item')) return; if (await send(() => host.item(V.cur, V.f), '항목을 수정했습니다')) { V.f = {}; closeOv(); } draw(); },
      picNo: () => { V.f.img = ''; if (V.ov) drawOv(); else draw(); },
      delOpt: (d) => { const p = poll(), o = itemOf(p, d.id); if (!o) return; sure("'" + o.name + "' 항목을 지울까요?", o.n ? '이 항목이 받은 ' + o.n + '표도 함께 지워지고 되돌릴 수 없습니다.' : '되돌릴 수 없습니다.', '지우기', () => send(() => host.delItem(p.id, o.id), '항목을 지웠습니다')); },
      close: () => { const p = poll(); sure('지금 마감할까요?', '더 이상 투표할 수 없습니다. ' + (host.noEnd ? '마감 뒤에도 다시 열 수 있습니다.' : '마감 뒤에도 마감 시간을 바꿔 다시 열 수 있습니다.'), '마감', () => send(() => host.close(p.id), '마감했습니다')); },
      del: () => { const p = poll(); sure('투표를 지울까요?', '항목과 받은 표가 모두 지워지고 되돌릴 수 없습니다.', '지우기', async () => { if (await send(() => host.del(p.id), '투표를 지웠습니다')) V = fresh(); }); },
      sureOk: async () => { const go = V.sure.go; await go(); closeOv(); draw(); }
    };
    document.addEventListener('click', (e) => {
      if (e.target.id === 'vtOv' && V.ov !== 'edit') return closeOv(); // 바깥을 누르면 닫기 (수정 중에는 입력이 날아가지 않게 그대로)
      const b = e.target.closest('[data-vt]'); if (!b || b.disabled || !b.closest('.vt')) return;
      e.preventDefault(); Promise.resolve(ACT[b.dataset.vt] && ACT[b.dataset.vt](b.dataset)).catch((x) => say(x.message));
    });
    document.addEventListener('input', (e) => {
      const k = e.target.dataset && e.target.dataset.vk; if (!k) return; const v = e.target.value;
      if (k === 'q') { V.q = v; const c = document.querySelector('[data-vt-cands]'); if (c) c.innerHTML = candsHtml(poll()); }
      else if (k === 'tN') V.tN = v; else if (k[0] === 'f') V.f[k.slice(2)] = v; else if (V.d && k[0] === 'd') V.d[k.slice(2)] = v; else if (V.d && k[0] === 'i') V.d.items[+k.slice(2)] = v;
    });
    document.addEventListener('change', async (e) => {
      if (!e.target.matches || !e.target.matches('[data-vt-file]') || !e.target.files[0]) return;
      try { V.f.img = await shrink(e.target.files[0], host.imgMax || 260000); } catch (x) { return say(x.message); }
      if (V.ov) drawOv(); else draw();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.dataset && e.target.dataset.vk === 'tN') { e.preventDefault(); ACT.txAdd(); } else if (e.key === 'Enter' && !e.isComposing && e.target.dataset && e.target.dataset.vk === 'd.nm') { e.preventDefault(); ACT.nmAdd(); } });
    return { html, reset: () => { V = fresh(); drawOv(); }, hide: closeOv,
      back: () => { if (V.ov) { closeOv(); return true; } if (V.view === 'list') return false; if (V.view === 'new' && V.d.id) ACT.formBack(); else ACT.list(); return true; } };
  };

  /* ---------- '나의 농구팀' 앱에 붙이기 (코모도 페이지에는 AppCtx 가 없어 건너뛴다) ---------- */
  const C = window.AppCtx, Ext = window.AppExt; if (!C || !Ext) return;
  const S = C.S, tid = () => S.route.teamId, onVote = () => S.route.page === 'team' && S.route.tab === 'vote';
  const UI = window.VoteUI({
    esc: C.esc, toast: C.toast, render: C.render, scope: () => tid() + '|' + (S.user || {}).id, top: () => '', me: () => (S.user || {}).id, needMe: () => {},
    canMake: () => !!(S.team && !S.team.opView && (S.team.perms || []).includes('poll')),
    members: () => S.team.members.map((m) => ({ id: m.userId, name: m.name })).sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    list: () => Api.listPolls(tid()), save: (d, reset) => Api.savePoll(tid(), d, reset), vote: (p, i, on) => { C.vibrate(15); return Api.votePoll(tid(), p, i, on); },
    item: (p, d) => Api.savePollItem(tid(), p, d), delItem: (p, i) => Api.deletePollItem(tid(), p, i), close: (p) => Api.closePoll(tid(), p), del: (p) => Api.deletePoll(tid(), p)
  });
  Ext.voteHtml = UI.html;
  const back0 = Ext.back; Ext.back = () => (onVote() && UI.back()) || (back0 ? back0() : false);
  const tab0 = C.A.tab; C.A.tab = (el, e) => { UI.reset(); return tab0(el, e); }; // 탭을 누르면 늘 목록부터
})();
