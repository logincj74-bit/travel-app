(() => {
  'use strict';
  window.createCollectionManager = function ({ kind, content, say, refresh }) {
    const isGroup = kind === 'group';
    const noun = isGroup ? '모임' : '공유 여행';
    const listURL = isGroup ? 'groups.html' : 'shared.html';
    const detailParam = isGroup ? 'room' : 'trip';
    const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
      ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
    const hiddenID = id => '<input type="hidden" name="id" value="' + escape(id) + '">';
    const button = (text, className = 'line') => '<button type="submit" class="btn ' + className + '">' + text + '</button>';
    const form = (action, id, label) => '<form class="collection-inline" data-collection-action="' +
      action + '">' + hiddenID(id) + button(label) + '</form>';
    let working = false;

    async function rpc(action, fields = {}) {
      const { data, error } = await window.travelAuth.rpc('travel_collection_action', { input: { kind, action, ...fields } });
      if (error) throw error;
      return data;
    }

    function entry(item, label = item.title) {
      const link = '<a class="btn line" href="' + listURL + '?' + detailParam + '=' + encodeURIComponent(item.id) + '">' +
        escape(label) + '</a>';
      const actions = !item.owner
        ? (item.room ? '<a class="link" href="groups.html?room=' + encodeURIComponent(item.room) + '">모임에서 관리</a>' :
          form('leave', item.id, '나가기'))
        : '<details><summary class="link">편집</summary><form data-collection-action="rename">' + hiddenID(item.id) +
          '<label>이름<input name="title" value="' + escape(item.title) + '" maxlength="' + (isGroup ? 80 : 100) + '" required></label>' +
          button('저장') + '</form></details>' + form('move', item.id, '삭제');
      return '<article class="collection-entry">' + link + '<div class="collection-actions">' + actions + '</div></article>';
    }

    const trashLink = '<a class="btn line" href="' + listURL + '?trash=1">' + noun + ' 휴지통</a>';

    async function showTrash() {
      const items = await rpc('trash');
      content.innerHTML = '<section class="collection-trash"><h2>' + noun + ' 휴지통</h2>' +
        '<a class="link" href="' + listURL + '">‹ 목록으로</a>' +
        (items.length ? '<form id="collection-purge" data-collection-action="purge">' +
          '<label class="collection-choice"><input type="checkbox" data-collection-all>전체 선택</label>' +
          items.map(item => '<div class="collection-trash-item"><label class="collection-choice">' +
            '<input type="checkbox" name="selected" value="' + escape(item.id) + '">' +
            '<span>' + escape(item.title) + '</span></label>' +
            '<button class="link" type="submit" name="restore" value="' + escape(item.id) + '">복원</button></div>').join('') +
          '<button class="btn danger" type="submit" data-collection-purge disabled>선택 영구 삭제</button></form>'
          : '<p>휴지통이 비어 있어요.</p>') + '</section>';
    }

    content.addEventListener('change', event => {
      const target = event.target.closest('#collection-purge');
      if (!target) return;
      const all = target.querySelector('[data-collection-all]');
      const boxes = [...target.querySelectorAll('input[name="selected"]')];
      if (event.target === all) boxes.forEach(box => { box.checked = all.checked; });
      const count = boxes.filter(box => box.checked).length;
      all.checked = count === boxes.length;
      all.indeterminate = count > 0 && !all.checked;
      const purge = target.querySelector('[data-collection-purge]');
      purge.disabled = count === 0;
      purge.textContent = count ? count + '개 영구 삭제' : '선택 영구 삭제';
    });

    content.addEventListener('submit', async event => {
      const target = event.target;
      const mode = target.dataset.collectionAction;
      if (!mode) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (working) return;
      const fields = new FormData(target);
      const action = event.submitter?.name === 'restore' ? 'restore' : mode;
      const id = action === 'restore' ? event.submitter.value : fields.get('id');
      const ids = fields.getAll('selected');
      const title = fields.get('title')?.trim();
      const prompts = {
        move: isGroup ? '이 모임을 휴지통으로 옮길까요? 복원할 때까지 멤버와 연결된 여행도 이용할 수 없어요.' :
          '이 공유 여행을 휴지통으로 옮길까요? 복원할 때까지 멤버도 여행을 열 수 없어요.',
        leave: isGroup ? '이 모임과 모임 여행에서 나갈까요?' : '이 공유 여행에서 나갈까요?',
        purge: isGroup ? '선택한 모임 ' + ids.length + '개와 채팅·연결된 여행을 영구 삭제할까요?' :
          '선택한 공유 여행 ' + ids.length + '개와 함께 만든 기록을 영구 삭제할까요?',
      };
      if (action === 'rename' && !title) { say('이름을 입력해 주세요.', true); return; }
      if (action === 'purge' && !ids.length) return;
      if (prompts[action] && !confirm(prompts[action])) return;
      working = true;
      const submit = event.submitter;
      if (submit) submit.disabled = true;
      say('');
      try {
        await rpc(action, action === 'purge' ? { ids } : action === 'rename' ? { id, title } : { id });
        const message = { move:'휴지통으로 옮겼어요.', restore:'복원했어요.', purge:'영구 삭제했어요.',
          rename:'이름을 저장했어요.', leave:'참여를 종료했어요.' }[action];
        if (action === 'restore' || action === 'purge') await showTrash();
        else await refresh();
        say(message);
      } catch (error) {
        say(error.code === '42501' ? '이 항목을 변경할 권한이 없거나 목록이 바뀌었어요.' :
          '변경할 수 없어요. 연결 상태를 확인한 뒤 다시 시도해 주세요.', true);
      } finally {
        working = false;
        if (submit) submit.disabled = false;
      }
    }, true);

    return { entry, trashLink, showTrash };
  };
})();
