/* 创建棋室选项弹窗：先选多人 / 人机，再决定执子与电脑难度 */
(function () {
  'use strict';

  const LEVEL_OPTIONS = [
    { value: 'easy', label: '简单' },
    { value: 'normal', label: '普通' },
    { value: 'hard', label: '困难' },
    { value: 'expert', label: '专家' },
  ];

  let openPromise = null;

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /** 生成一组互斥选项按钮，选中项加 aria-pressed */
  function buildGroup(items, value, onPick, compact) {
    const wrap = make('div', 'create-opts' + (compact ? ' compact' : ''));
    const buttons = items.map((item) => {
      const btn = make('button', 'create-opt');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(item.value === value));
      btn.appendChild(make('strong', '', item.label));
      if (item.hint) btn.appendChild(make('small', '', item.hint));
      btn.addEventListener('click', () => {
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        onPick(item.value);
      });
      wrap.appendChild(btn);
      return btn;
    });
    return wrap;
  }

  /**
   * 打开创建棋室弹窗。
   * @param {object} config
   *   colors: [{ value, label, hint }] 可选，人机对战时显示的执子选项
   *   defaultColor: 默认执子
   *   levels: 是否显示电脑难度
   *   aiHint: 人机对战选项的副标题
   *   aiNote: 没有执子 / 难度时的补充说明
   * @returns {Promise<{mode:'multi'|'ai', humanColor:string, aiLevel:string}|null>}
   */
  function openCreateDialog(config) {
    if (openPromise) return openPromise;
    const cfg = config || {};

    let resolveFn = null;
    let closed = false;
    const promise = new Promise((resolve) => { resolveFn = resolve; });
    openPromise = promise;

    const prevFocus = document.activeElement;
    const state = {
      mode: 'multi',
      humanColor: cfg.defaultColor || (cfg.colors && cfg.colors[0] ? cfg.colors[0].value : ''),
      aiLevel: 'normal',
    };

    const modal = make('div', 'create-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '创建棋室');

    const card = make('div', 'create-card');
    card.appendChild(make('h3', '', '创建棋室'));
    card.appendChild(make('p', 'create-sub', '先决定这一局怎么下'));

    const modeField = make('div', 'create-field');
    modeField.appendChild(make('span', 'create-label', '对战方式'));
    const modeGroup = buildGroup([
      { value: 'multi', label: '多人对战', hint: '把链接发给朋友，等对手入座' },
      { value: 'ai', label: '人机对战', hint: cfg.aiHint || '立刻开局，与电脑对弈' },
    ], state.mode, (v) => { state.mode = v; syncAiFields(); });
    modeField.appendChild(modeGroup);
    card.appendChild(modeField);

    let colorField = null;
    if (cfg.colors && cfg.colors.length) {
      colorField = make('div', 'create-field');
      colorField.appendChild(make('span', 'create-label', '我的执子'));
      colorField.appendChild(buildGroup(cfg.colors, state.humanColor, (v) => { state.humanColor = v; }, true));
      card.appendChild(colorField);
    }

    let levelField = null;
    if (cfg.levels) {
      levelField = make('div', 'create-field');
      levelField.appendChild(make('span', 'create-label', '电脑难度'));
      levelField.appendChild(buildGroup(LEVEL_OPTIONS, state.aiLevel, (v) => { state.aiLevel = v; }, true));
      card.appendChild(levelField);
    }

    const hint = make('p', 'create-hint', '');
    card.appendChild(hint);

    const actions = make('div', 'create-actions');
    const cancelBtn = make('button', 'btn btn-ghost btn-sm', '取消');
    cancelBtn.type = 'button';
    const okBtn = make('button', 'btn btn-primary btn-sm', '创建棋室');
    okBtn.type = 'button';
    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    card.appendChild(actions);

    modal.appendChild(card);

    function syncAiFields() {
      const isAI = state.mode === 'ai';
      const hasPick = !!(colorField || levelField);
      if (colorField) colorField.hidden = !isAI;
      if (levelField) levelField.hidden = !isAI;
      // 没有执子 / 难度可选的棋种（飞行棋、暗兽棋）用一行说明代替
      hint.textContent = hasPick ? '' : (cfg.aiNote || '人机对战由你与电脑一对一，其他玩家只能观战。');
      hint.hidden = hasPick || !isAI;
    }

    function close(result) {
      if (closed) return;
      closed = true;
      openPromise = null;
      cancelBtn.removeEventListener('click', onCancel);
      okBtn.removeEventListener('click', onOk);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      if (modal.parentNode) modal.parentNode.removeChild(modal);
      if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
        prevFocus.focus();
      }
      resolveFn(result);
    }

    const onCancel = () => close(null);
    const onOk = () => close({ mode: state.mode, humanColor: state.humanColor, aiLevel: state.aiLevel });
    const onBackdrop = (e) => { if (e.target === modal) close(null); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };

    cancelBtn.addEventListener('click', onCancel);
    okBtn.addEventListener('click', onOk);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);

    document.body.appendChild(modal);
    syncAiFields();
    okBtn.focus();

    return promise;
  }

  window.openCreateDialog = openCreateDialog;
})();
