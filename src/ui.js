// 书信簿 · 界面
// 简单模式：写信 / 信件 / 时间线 / 设置（人物、套语、注入预览在高级模式）。写信页像文档一样，直接在信纸上写。
// 简单模式：存档 + 暗号（聊天里写信的暗号，这一轮就把信交给 AI）。
// 高级模式：寄送、转交、知情过滤、自动注入，以及段落与关键词、流转记录、知情一览、套语、注入预览。

import {
    KINDS, STATUSES, AUTHENTICITY, EVENT_TYPES, LEVEL_LABELS,
    createLetter, normalizeLetter, normalizePerson, resegment, segmentPosition, knowledgeTable, normalizeCode, nextCode, pairFolder,
    parseTags, parseNames, splitSamples, findPerson, clone, normalizeDate,
    folderList, lettersInFolder, addFolder, renameFolder, removeFolder, cleanFolderName, MARKS, stripMarks, bodyHash, IMPORTANCE, WEIGHT_LABELS, SHEETS, NOTE_STYLES, isNote, noteWord, noteLook,
} from './model.js';
import { allPresets, POSITIONS, LANGS } from './presets.js';
import {
    addDays, formatDateLine, guessLang, deliveryEvents, arrivalOf,
    buildReplyPrompt, cleanReply, EXAMPLE_PROFILES,
    buildTranslatePrompt, TRANSLATE_TARGETS, TRANSLATE_STYLES,
    viaReceivedEvents, VIA_ACTIONS, threadBetween, viaDeadline, nextEventId,
    HEAD_FIELDS, guessHeadFromThread, buildFillPrompt, parseFill, letterCallName, buildBlurbPrompt, cleanBlurb,
} from './correspondence.js';
import { detectInChat, chunkChat, buildImportPrompt, parseImportResponse, sliceVerbatim, dropParagraphs, findDuplicate, buildShellPrompt, parseShellResponse, findShellDuplicate, SHELL_STATES, DEFAULT_NOTE_WORDS, DEFAULT_NOTE_WRITTEN } from './importer.js';
import { API_MODES, listProfiles, testConnection, fetchModels } from './api.js';
import { playSeal, playOpen, WAX_LABELS, ENVELOPE_LABELS } from './envelope.js';
import { STYLE_PACKS, STYLE_KEYS, applyStyle, pickStyle, findStyle, personStyle, boundPeople, lookFor } from './styles.js';
import { meaningOf, labelWithWarn, lookWarnings } from './meanings.js';
import { ENCLOSURE_KINDS, normalizeEnclosure, extractEnclosures, enclosureText } from './enclosures.js';
import { WHERE_STATES, whereNow, whereText, DELIVERY_STATES, deliveryState, deliveryText } from './whereabouts.js';
import { correspondentPairs, buildTimeline, pairSummary, replyInfo, REPLY_STATES } from './timeline.js';
import { knowledgePeople, knowledgeOf, letterLabel as knowLabel } from './knowledge.js';
import { paginate, pagesText, sideLabel, pageLayout } from './pages.js';
import { exportLetters, exportFileName } from './exporter.js';
import { HANDS, ORIENTATIONS, handClasses, paperClasses, renderBody, analyze, scriptLang, renderOptions, WOBBLE_LABELS, WEAR_LABELS, paperLayer, ensureWearFilters, hashSeed, INKS, inkColor, inkContrast, paperStyle, SIZE_LABELS, CJK_SIZE_LABELS } from './render.js';

const PAPERS = { plain: '素白', cream: '奶油棉纸', aged: '泛黄旧纸', lined: '横格信笺', redline: '红线信笺', blue: '淡蓝航空信纸' };
const FONTS = Object.fromEntries(Object.entries(HANDS).map(([k, v]) => [k, `字迹：${v.label}`]));
const LENGTH_LABELS = { natural: '按本人习惯', short: '短', medium: '中', long: '长（可带附言）' };
const PS_TEXT = { zh: '\n\n又及：', fr: '\n\nP.-S. ', en: '\n\nP.S. ', de: '\n\nPS: ' };

function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function asText(v, sep = '、') {
    return Array.isArray(v) ? v.join(sep) : (v ?? '');
}
function options(map, current) {
    return Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === current ? 'selected' : ''}>${esc(v)}</option>`).join('');
}
function preview(text, n = 60) {
    const t = stripMarks(String(text || '')).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n) + '…' : t;
}
// 光标在文本框里的位置（相对文本框左上角）：用一个看不见的“影子”盒子照着排一遍字来量
function caretOffset(ta) {
    try {
        const cs = getComputedStyle(ta);
        const div = document.createElement('div');
        for (const p of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle',
            'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform', 'tabSize', 'writingMode', 'direction'])
            div.style[p] = cs[p];
        Object.assign(div.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: cs.wordBreak, height: 'auto', overflow: 'hidden' });
        const pos = ta.selectionEnd ?? ta.value.length;
        div.textContent = ta.value.slice(0, pos);
        const mark = document.createElement('span');
        mark.textContent = ta.value.slice(pos, pos + 1) || '.';
        div.appendChild(mark);
        document.body.appendChild(div);
        const top = mark.offsetTop - ta.scrollTop;
        const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6 || 24;
        div.remove();
        return { top, height: Math.max(mark.offsetHeight, lh) };
    } catch { return null; }
}
function charCount(text) {
    return stripMarks(String(text || '')).replace(/\s/g, '').length;
}
function daysBetween(a, b) {
    const pa = Date.parse(a), pb = Date.parse(b);
    if (Number.isNaN(pa) || Number.isNaN(pb)) return null;
    return Math.round((pb - pa) / 86400000);
}

export class UI {
    /**
     * @param {import('./store.js').Store} store
     * @param {object} hooks 由 index.js 提供的酒馆接口
     */
    constructor(store, hooks) {
        this.store = store;
        this.hooks = hooks;
        this.tab = 'list';
        this.draft = null;
        this.search = '';
        this.presetLang = '';
        this.openSections = new Set();
        this.busy = false;
    }

    get archive() { return this.store.archive; }
    get expert() { return this.hooks.getMode() === 'expert'; }

    mount() {
        const root = document.createElement('div');
        root.id = 'epi-root';
        root.className = 'epi-hidden';
        root.style.setProperty('--edit', String(this.editZoom()));
        root.innerHTML = `
            <div class="epi-window" role="dialog" aria-label="书信簿">
                <div class="epi-header">
                    <span class="epi-title">✉ 书信簿</span>
                    <nav class="epi-tabs"></nav>
                    <div class="epi-mode" title="简单模式：存档信件 + 暗号。高级模式：寄送、转交、知情过滤、自动注入等全部功能">
                        <button data-act="mode" data-mode="simple">简单</button><button data-act="mode" data-mode="expert">高级</button>
                    </div>
                    <button class="epi-close" data-act="close" title="关闭">✕</button>
                </div>
                <div class="epi-body"></div>
            </div>
            <div class="epi-reader-wrap epi-hidden"></div>
            <div class="epi-dialog-wrap epi-hidden"></div>`;
        document.body.appendChild(root);
        ensureWearFilters();
        this.mountPostbox();
        this.root = root;
        this.body = root.querySelector('.epi-body');
        root.addEventListener('click', e => this.onClick(e));
        root.addEventListener('input', e => this.onInput(e));
        root.addEventListener('change', e => this.onInput(e));
        // 把 txt 文件拖进信件列表：当稿件导入（写信页里拖进来不管，免得打断写字）
        const txtFiles = e => [...(e.dataTransfer?.files || [])].filter(f => /\.txt$/i.test(f.name) || f.type === 'text/plain');
        root.addEventListener('dragover', e => { if (this.tab === 'list' && [...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); root.classList.add('epi-dropping'); } });
        root.addEventListener('dragleave', e => { if (!root.contains(e.relatedTarget)) root.classList.remove('epi-dropping'); });
        root.addEventListener('drop', e => {
            root.classList.remove('epi-dropping');
            if (this.tab !== 'list') return;
            const fs = txtFiles(e);
            if (!fs.length) return;
            e.preventDefault();
            this.importManuscripts(fs);
        });
        root.addEventListener('toggle', e => {
            const sec = e.target?.dataset?.sec;
            if (!sec) return;
            if (e.target.open) this.openSections.add(sec); else this.openSections.delete(sec);
        }, true);
        root.addEventListener('keydown', e => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && this.tab === 'edit' && this.draft) {
                e.preventDefault();
                this.saveDraft();
                this.rerenderKeepScroll();
                return;
            }
            // 信纸上的格式快捷键
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.target.classList?.contains('epi-page')) {
                const mark = { b: '**', d: '~~', u: '__', arrowup: '++' }[e.key.toLowerCase()];
                if (mark) { e.preventDefault(); this.wrapMark(mark); }
            }
        });
    }

    tabs() {
        return this.expert
            ? [['edit', '✎ 写信'], ['list', '信件'], ['timeline', '时间线'], ['know', '谁知道什么'], ['people', '人物'], ['presets', '套语'], ['preview', '注入预览'], ['settings', '⚙ 设置']]
            : [['edit', '✎ 写信'], ['list', '信件'], ['timeline', '时间线'], ['know', '谁知道什么'], ['settings', '⚙ 设置']];
    }

    isOpen() { return !this.root.classList.contains('epi-hidden'); }

    open(tab) {
        this.root.classList.remove('epi-hidden');
        this.show(tab || this.tab);
        this.hooks.onPanel?.(true);
    }

    close() {
        if (this.draft && this.draftDirty && !confirm('这封信有未保存的修改，确定关闭吗？')) return;
        this.root.classList.add('epi-hidden');
        this.hooks.onPanel?.(false);
    }

    show(tab) {
        if (!this.tabs().some(([k]) => k === tab)) tab = 'list';
        this.tab = tab;
        this.root.querySelector('.epi-tabs').innerHTML = this.tabs()
            .map(([k, v]) => `<button data-tab="${k}" class="${k === tab ? 'active' : ''}">${v}</button>`).join('');
        this.root.querySelectorAll('.epi-mode button').forEach(b => b.classList.toggle('active', b.dataset.mode === this.hooks.getMode()));
        const r = {
            list: () => this.renderList(),
            timeline: () => this.renderTimeline(),
            know: () => this.renderKnow(),
            edit: () => this.renderComposer(),
            people: () => this.renderPeople(),
            presets: () => this.renderPresets(),
            preview: () => this.renderPreview(),
            settings: () => this.renderSettings(),
        }[tab];
        // 重绘前先让输入框失焦；失焦触发的 change 事件在重绘期间忽略（内容已经在 input 事件里同步过了）
        this.rendering = true;
        try {
            const active = document.activeElement;
            if (active && this.body.contains(active)) active.blur();
            this.body.innerHTML = r ? r() : '';
        } finally {
            this.rendering = false;
        }
        this.body.scrollTop = 0;
        if (tab === 'edit') this.fitPage();
    }

    rerenderKeepScroll() {
        const y = this.body.scrollTop;
        this.show(this.tab);
        this.body.scrollTop = y;
        if (this.draftDirty) this.setDirty();
    }

    refresh() {
        if (this.root.classList.contains('epi-hidden') || this.tab === 'edit') return;
        // 你正在填的小表单、正在打字的格子：后台更新先不重画，免得打的字没了
        const active = document.activeElement;
        if (this.inlineEdit || this.nowEditing || this.memClearOpen || this.fillOpen || (active && this.body.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) { this.refreshPending = true; return; }
        this.refreshPending = false;
        const y = this.body.scrollTop;
        this.show(this.tab);
        this.body.scrollTop = y;
    }

    // 省 token：一行数字，看看书信簿占了多少
    tokenStatsHtml() {
        const t = this.hooks.tokenStats?.();
        if (!t) return '';
        const k = n => (n >= 1000 ? `${(n / 1000).toFixed(1)} 千` : `${n}`);
        const keep = Number(this.getS('trimOldLetters')) || 0;
        return `<div class="epi-token-stats epi-muted">
            📏 世界书里书信簿的条目：${t.entries} 条，共约 ${k(t.chars)} 字（只有聊到相关的人和信时才发给 AI，不是每轮都发）。<br>
            聊天里整封的信：约 ${k(t.embedded)} 字${keep > 0 ? `，其中 ${k(t.old)} 字在 ${keep} 层以前，发给 AI 时只留一句话` : '，每一轮都会整封发给 AI'}${t.lastSaved ? `（上一轮省了约 ${k(t.lastSaved)} 字）` : ''}。
        </div>
        <div class="epi-row epi-trim" title="用暗号交给 AI 的信会整封写进你的消息，留在聊天记录里，以后每一轮都再发一遍。设个层数：比这更早的消息里的信，发给 AI 时换成一句话（AI 当时已经读过；谁记得什么由世界书的记忆负责）。只影响发给 AI 的内容，聊天记录里还是整封信。填 0 不省。">
            <span>省 token：</span><input class="text_pole" type="number" min="0" step="1" data-s="trimOldLetters" value="${keep}"><span>层以前的消息里的信，发给 AI 时只留一句话（0 = 一直整封发）</span>
        </div>`;
    }

    // 一键补全旧信（设置 → 读信的记忆）
    fillPanelHtml() {
        const c = this.hooks.fillCounts?.() || { blurbs: 0, memories: 0, memLetters: 0, notes: 0 };
        const ai = this.hooks.aiOn();
        const busy = this.fillBusy;
        return `<div class="epi-inline epi-fill">
            <p>这张角色卡的信里，还缺这些（每一项都可以不选）：</p>
            <label class="checkbox_label"><input type="checkbox" id="epi-fill-blurb" ${c.blurbs && ai ? 'checked' : ''} ${c.blurbs && ai ? '' : 'disabled'}> 💬 没有一句话简介的：让 AI 写一句（${c.blurbs} 封，每封一次调用）</label>
            <label class="checkbox_label"><input type="checkbox" id="epi-fill-mem" ${c.memories && ai ? 'checked' : ''} ${c.memories && ai ? '' : 'disabled'}> 🧠 旧的读后记忆：补上分量和“新知道的事”（${c.memories} 段，在 ${c.memLetters} 封信里，每封一次调用；不改记忆原文）</label>
            <label class="checkbox_label"><input type="checkbox" id="epi-fill-notes" ${c.notes ? '' : 'disabled'}> 🗒 旧纸条的暗号【信N】改成【条N】（${c.notes} 张，不用 AI）<span class="epi-muted">——改完以后，聊天里以前写的旧暗号就对不上了，只在新消息里用新暗号</span></label>
            ${ai ? '' : '<p class="epi-muted">AI 接口在「总开关」里关着：只能改纸条暗号。</p>'}
            <div class="epi-inline-actions"><span class="epi-muted" data-role="fill-progress">${busy ? esc(busy) : ''}</span><button class="menu_button" data-act="fill-open">${busy ? '收起' : '取消'}</button><button class="menu_button epi-primary" data-act="fill-run" ${busy || !(c.blurbs || c.memories || c.notes) ? 'disabled' : ''}>开始补全</button></div>
        </div>`;
    }

    async runFill() {
        const q = id => this.root.querySelector(id)?.checked;
        const opts = { blurbs: !!q('#epi-fill-blurb'), memories: !!q('#epi-fill-mem'), renumber: !!q('#epi-fill-notes') };
        if (!opts.blurbs && !opts.memories && !opts.renumber) { toastr?.info('没有勾选'); return; }
        this.fillBusy = '开始……';
        this.rerenderKeepScroll();
        try {
            const r = await this.hooks.fillOld(opts, (i, n, what) => {
                this.fillBusy = `${i}/${n} ${what}`;
                const el = this.root.querySelector('[data-role="fill-progress"]');
                if (el) el.textContent = this.fillBusy;
            });
            const parts = [r.blurbs && `写了 ${r.blurbs} 句简介`, r.memories && `补了 ${r.memories} 段记忆`, r.notes && `改了 ${r.notes} 张纸条的暗号（${r.renamed.join('、')}）`, r.failed && `${r.failed} 处没成功，可以再点一次`].filter(Boolean);
            toastr?.success(parts.join('；') || '没有要补的', '🧩 一键补全');
        } catch (e) {
            toastr?.error('补全失败：' + (e.message || e));
        } finally {
            this.fillBusy = '';
            this.rerenderKeepScroll();
        }
    }

    // ================= 谁知道什么 =================

    renderKnow() {
        const A = this.scopedArchive();
        const people = knowledgePeople(A);
        if (!people.length) return `<div class="epi-empty">还没有人读过信。角色在剧情里读了信以后，书信簿会整理“TA 记得什么、从信里新知道了什么”，这里就会按人列出来。</div>`;
        const char = this.hooks.getCharName?.() || '';
        if (!this.knowPerson || !people.some(p => this.isSamePerson(p.name, this.knowPerson))) this.knowPerson = (people.find(p => this.isSamePerson(p.name, char)) || people[0]).name;
        const k = knowledgeOf(A, this.knowPerson);
        const P = esc(this.knowPerson);
        const dots = w => (w ? `<span class="epi-mem-w w${w}" title="${esc(WEIGHT_LABELS[w])}">${'●'.repeat(w)}${'○'.repeat(3 - w)}</span>` : '');
        const link = l => `<a href="#" data-act="read" data-id="${esc(l.id)}">${isNote(l) ? '🗒 ' : ''}${esc(knowLabel(l))}</a>`;
        const factRow = (f, del) => `<div class="epi-know-fact"><span class="epi-chip">${esc(f.kind || '其他')}</span>${esc(f.fact)} <span class="epi-muted">— ${link(f.letter)}</span>${del ? `<a href="#" class="epi-mem-fact-x" data-act="mem-fact-del" data-id="${esc(f.letter.id)}" data-mi="${f.mi}" data-i="${f.i}" title="删掉这一条">✕</a>` : ''}</div>`;
        return `<div class="epi-know">
            <div class="epi-know-people">${people.map(p => `<button class="epi-pick ${this.isSamePerson(p.name, this.knowPerson) ? 'active' : ''}" data-act="know-person" data-name="${esc(p.name)}">${esc(p.name)} <span class="epi-muted">${p.read ? `读 ${p.read}` : ''}${p.read && p.wrote ? ' · ' : ''}${p.wrote ? `写 ${p.wrote}` : ''}</span></button>`).join('')}</div>
            <p class="epi-muted">来自每封信的“读后记忆”。想补全旧信，到设置 →「读信的记忆」里点「一键补全」。</p>

            <h4>🔍 ${P} 从信里知道的事</h4>
            ${k.learnedBy.length ? k.learnedBy.map(g => `<div class="epi-know-group"><div class="epi-know-about">关于 <b>${esc(g.about)}</b></div>${g.facts.map(f => factRow(f, f.person)).join('')}</div>`).join('') : `<p class="epi-muted">还没有记下。${P} 读信以后，AI 会把 TA 从信里新知道的事（家庭、过去、身体、处境、秘密、打算……）记在这里。</p>`}

            <h4>👁 别人从信里知道的、关于 ${P} 的事</h4>
            ${k.aboutMe.length ? k.aboutMe.map(f => `<div class="epi-know-fact"><b>${esc(f.who)}</b> 知道了 <span class="epi-chip">${esc(f.kind || '其他')}</span>${esc(f.fact)} <span class="epi-muted">— ${link(f.letter)}</span></div>`).join('') : '<p class="epi-muted">还没有。</p>'}

            <h4>📖 ${P} 读过的（${k.read.length}）</h4>
            ${k.read.length ? k.read.map(({ letter: l, memory: m }) => `<div class="epi-know-row">${dots(m.weight)} ${link(l)}${m.gist ? ` <span class="epi-muted">“${esc(m.gist)}”</span>` : ''}</div>`).join('') : '<p class="epi-muted">还没有。</p>'}

            <h4>✍ ${P} 写的（${k.wrote.length}）</h4>
            ${k.wrote.length ? k.wrote.map(({ letter: l, readers }) => `<div class="epi-know-row">${link(l)} <span class="epi-muted">${readers.length ? `读过：${readers.map(r => `${esc(r.person)}${r.weight ? ` ${'●'.repeat(r.weight)}` : ''}`).join('、')}` : '还没人读过'}</span></div>`).join('') : '<p class="epi-muted">还没有。</p>'}
        </div>`;
    }

    // ================= 通信时间线 =================

    renderTimeline() {
        const pairs = correspondentPairs(this.scopedArchive());
        if (!pairs.length) {
            const none = Object.values(this.archive.letters).filter(l => !l.scope).length;
            const sc = this.hooks.getScope?.();
            return `<div class="epi-empty">${sc ? `「${esc(sc.name)}」这张角色卡还没有信。` : '还没有寄出的信。'}写几封信、或者从聊天记录里找信以后，这里会按日期排出谁和谁的通信。${sc && none ? `<br><br>还有 ${none} 封以前的信没分给角色卡：到「信件」里选“还没归属的旧信”，可以归给这张卡，或者删掉。` : ''}</div>`;
        }
        if (this.tlPair && !pairs.some(p => p.key === this.tlPair) && this.tlPair !== '*') this.tlPair = '';
        const key = this.tlPair || pairs[0].key;
        const [a, b] = key === '*' ? ['', ''] : key.split('\u0001');
        const tf = this.tlFolder;
        const items = buildTimeline(this.scopedArchive(), { a, b }).filter(i => tf == null || (tf === '' ? !i.letter.folder : i.letter.folder === tf)).filter(i => this.kindOk(i.letter)).filter(i => !this.onlyPending || this.isPending(i.letter)).filter(i => !this.onlyAwaiting || this.isAwaiting(i.letter));
        const sum = a ? pairSummary(this.scopedArchive(), a, b) : null;
        const side = i => (!a ? 'full' : this.isSamePerson(i.from, a) ? 'left' : 'right');
        const fmtMonth = m => (m ? m.replace(/^(\d{4})-0?(\d+)$/, '$1 年 $2 月') : '日期不详');
        let lastMonth = null;
        const rows = items.map(i => {
            const l = i.letter;
            const chips = [];
            if (i.readers.length) chips.push(`<span class="epi-chip" title="${esc(i.readers.map(r => `${r.who}${r.date ? ` ${r.date}` : ''}`).join('、'))}">👁 ${esc(i.readers.map(r => r.who).join('、'))} 读过</span>`);
            if (l.code) chips.push(`<span class="epi-chip epi-code" data-act="copy-code" data-code="${esc(l.code)}">${esc(l.code)}</span>`);
            const reply = i.inReplyTo ? `<div class="epi-tl-reply">↩ 回复 <a href="#" data-act="read" data-id="${esc(i.inReplyTo.id)}">${esc(i.inReplyTo.author)} ${esc(i.inReplyTo.writtenAt || '')} 的信</a></div>` : '';
 const laterSame = items.some(x => x !== i && x.date > i.date && this.isSamePerson(x.from, i.from));
            const unanswered = this.isAwaiting(l) && (l.replied === 'no' || (a && !laterSame)) ? `<div class="epi-tl-owe">${esc(i.to)} 还没回这封</div>` : '';
            const head = i.month !== lastMonth ? `<div class="epi-tl-month">${esc(fmtMonth(i.month))}</div>` : '';
            lastMonth = i.month;
            const gap = i.gap && i.gap > 1 && head === '' ? `<div class="epi-tl-gap">隔了 ${i.gap} 天</div>` : (i.gap && i.gap > 1 ? `<div class="epi-tl-gap">距上一封 ${i.gap} 天</div>` : '');
            const when = l.writtenAt || (i.date ? `剧情里 ${i.date}` : (i.floor != null ? `第 ${i.floor} 层` : ''));
            const open = this.tlExpanded?.has(l.id);
            if (!open) {
                // 收起：只留一句简介
                const bits = [isNote(l) ? '' : deliveryText(l), isNote(l) ? '' : this.isAwaiting(l) ? '⏳ 等回信' : l.replied === 'none' ? '— 不用回' : (l.replied === 'yes' || (deliveryState(l) === 'delivered' && i.reply.state === 'yes') ? '↩ 已回' : ''), i.readers.length ? `👁 ${i.readers.map(r => r.who).join('、')}` : '', l.memories?.length ? '🧠' : '', l.whereabouts?.suggest ? '📍？' : ''].filter(Boolean);
                return `${head}${gap}<div class="epi-tl-item epi-tl-${side(i)}">
                <div class="epi-tl-card epi-tl-mini" data-act="tl-toggle" data-id="${esc(l.id)}" title="点开看详细">
                    <div class="epi-tl-top"><span class="epi-tl-arrow">▸</span>${isNote(l) ? '🗒 ' : ''}<b>${esc(l.author || '？')} → ${esc(i.to || '？')}</b> <span class="epi-muted">${esc(when)}</span>${l.code ? ` <span class="epi-muted">${esc(l.code)}</span>` : ''}</div>
                    <div class="epi-tl-oneline">${esc(bits.join(' · '))}<span class="epi-muted">${bits.length ? ' — ' : ''}${l.blurb ? esc(l.blurb) : l.title ? `「${esc(l.title)}」` : esc(preview(l.body, 28))}</span></div>
                </div>
            </div>`;
            }
            return `${head}${gap}<div class="epi-tl-item epi-tl-${side(i)}">
                <div class="epi-tl-card" data-act="noop" data-id="${esc(l.id)}">
                    <div class="epi-tl-top"><a href="#" class="epi-tl-arrow" data-act="tl-toggle" data-id="${esc(l.id)}" title="收起">▾</a>${isNote(l) ? '🗒 ' : ''}<b>${esc(l.author || '？')} → ${esc(i.to || '？')}</b> <span class="epi-muted">${esc(when)}${l.placeFrom ? ` · ${esc(l.placeFrom)}` : ''}</span><a href="#" class="epi-tl-open" data-act="read" data-id="${esc(l.id)}">📖 打开信</a></div>
                    ${this.tlWhereHtml(l, i)}
                    ${this.tlStoryHtml(l, i)}
                    ${reply}
                    <div class="epi-tl-preview" data-act="read" data-id="${esc(l.id)}" title="点一下打开这封信">${l.title ? `「${esc(l.title)}」 ` : ''}${l.shell ? '（正文还没写）' : esc(preview(l.body, 70))}</div>
                    <div class="epi-tl-chips">${chips.join(' ')}</div>
                    ${unanswered}
                    ${this.tlMemoriesHtml(l, i)}
                </div>
            </div>`;
        });
        return `<div class="epi-timeline">
            ${this.kindTabs()}
            <div class="epi-tl-bar">
                <label>看谁和谁的通信<select class="text_pole" data-act="tl-pair">
                    ${pairs.map(p => `<option value="${esc(p.key)}" ${p.key === key ? 'selected' : ''}>${esc(p.a)} ⇄ ${esc(p.b)}（${p.count} 封）</option>`).join('')}
                    <option value="*" ${key === '*' ? 'selected' : ''}>所有的信</option>
                </select></label>
                ${folderList(this.archive).length ? `<label>文件夹<select class="text_pole" data-act="tl-folder">
                    <option value="*" ${tf == null ? 'selected' : ''}>全部</option>
                    ${folderList(this.archive).map(f => `<option value="${esc(f)}" ${tf === f ? 'selected' : ''}>📁 ${esc(f)}</option>`).join('')}
                    <option value="" ${tf === '' ? 'selected' : ''}>未分类</option>
                </select></label>` : ''}
                <button class="menu_button ${this.onlyPending ? 'epi-primary' : ''}" data-act="only-pending" title="只看还没送到的信">📮 还没送到</button>
                <button class="menu_button ${this.onlyAwaiting ? 'epi-primary' : ''}" data-act="only-awaiting" title="只看已经送到、还在等对方回信的信（回信状态可以在每封信的“↩ 回信”那一行自己改）">⏳ 等回信</button>
                <div class="epi-tl-update">
                    <button class="menu_button epi-primary" data-act="tl-update" ${this.hooks.hasChat() ? '' : 'disabled title="先打开一个聊天"'} title="马上看一遍最近的剧情：信收到了没有、谁读了、信现在在哪；高级模式还会推算剧情日期、把到日子的信送到">🔄 更新状态</button>
                    <span class="epi-muted">${this.hooks.hasChat() ? (this.hooks.getLastStatusFloor?.() != null ? `上次更新到第 ${this.hooks.getLastStatusFloor()} 层` : '这个聊天还没更新过') : ''}</span>
                </div>
            </div>
            <div class="epi-tl-foldall"><a href="#" data-act="tl-expand-all">全部展开</a> · <a href="#" data-act="tl-collapse-all">全部收起</a></div>
            ${this.tlResult ? `<div class="epi-tl-result"><button class="epi-tl-result-x" data-act="tl-result-close" title="收起">✕</button>${this.tlResult}</div>` : ''}
            ${sum ? `<div class="epi-tl-sum">
                <span><b>${esc(a)}</b> 写了 ${sum.fromA} 封，<b>${esc(b)}</b> 写了 ${sum.fromB} 封</span>
                ${sum.last ? `<span>最近一封：${esc(sum.last.date || '日期没记')} ${esc(sum.last.from)} → ${esc(sum.last.to)}</span>` : ''}
                ${sum.owes ? `<span class="epi-tl-owe">现在等 ${esc(sum.owes)} 回信</span>` : ''}
                ${sum.inTransit.length ? `<span class="epi-transit">📮 ${sum.inTransit.length} 封还在路上</span>` : ''}
            </div>
            <div class="epi-tl-legend"><span>← ${esc(a)} 写的</span><span>${esc(b)} 写的 →</span></div>` : ''}
            <div class="epi-tl-list ${a ? '' : 'epi-tl-all'}">${this.withNowPointer(items, rows)}</div>
        </div>`;
    }

    // 时间线：信寄到了哪、现在在哪
    // 时间线：这封信在剧情里的经过（AI 记的可以删，也可以自己加）
    tlStoryHtml(l, i) {
        const st = i.story || [];
        const row = e => `<div class="epi-tl-ev">${e.date ? `<span class="epi-tl-ev-d">${esc(e.date)}</span>` : ''}${e.mes != null ? `<span class="epi-muted">第 ${esc(e.mes)} 层</span>` : ''}<span><b>${esc(e.who || '？')}</b> ${esc(e.label)}${e.to ? ` → ${esc(e.to)}` : ''}${e.place ? ` · ${esc(e.place)}` : ''}${e.note ? ` <span class="epi-muted">${esc(e.note)}</span>` : ''}</span>${e.auto ? '<span class="epi-chip" title="AI 从剧情里记下的">AI</span>' : ''}<a href="#" class="epi-tl-ev-x" data-act="ev-del" data-id="${esc(l.id)}" data-ev="${esc(e.id)}" title="删掉这一条">✕</a></div>`;
        const head = `<div class="epi-tl-ev-head">🕰 经过 <a href="#" data-act="ev-add" data-id="${esc(l.id)}">${this.inlineEdit?.id === l.id && this.inlineEdit.kind === 'ev' ? '收起' : '＋ 记一条'} ▾</a></div>${this.inlineFor(l, 'ev')}`;
        if (!st.length) return `<div class="epi-tl-story epi-tl-story-empty">${head}<span class="epi-muted">还没记。信在剧情里出现（写暗号）以后，AI 会把写好、寄出、收到、读、转交记在这里；也可以自己记。</span></div>`;
        const show = st.slice(0, 6), rest = st.slice(6);
        return `<div class="epi-tl-story">${head}${show.map(row).join('')}${rest.length ? `<details data-act="noop"><summary>还有 ${rest.length} 条</summary>${rest.map(row).join('')}</details>` : ''}</div>`;
    }

    // 时间线里插一根“剧情现在到哪了”的指针
    withNowPointer(items, rows) {
        const date = this.hooks.getStoryDate?.() || '';
        const f = this.hooks.getFloor?.() || 0;
        const chat = this.hooks.hasChat?.();
        const ptr = `<div class="epi-tl-now"><span class="epi-tl-now-dot"></span><span>▶ 剧情现在：${date ? `<b>${esc(date)}</b>` : '<span class="epi-muted">日期没记</span>'}${chat ? ` · 第 ${f} 层` : ''}</span>
            ${this.nowEditing ? `<input class="text_pole epi-now-input" id="epi-now-date" value="${esc(date)}" placeholder="1890-07-05"> <a href="#" data-act="now-save">保存</a> · <a href="#" data-act="now-edit">取消</a>` : `<a href="#" data-act="now-edit">改日期</a>`}${chat ? ' · <a href="#" data-act="now-infer">AI 推算</a>' : ''}</div>`;
        let at = rows.length;
        if (date) {
            const nd = normalizeDate(date) || date;
            const k = items.findIndex(i => i.date && i.date > nd);
            if (k >= 0) at = k;
        }
        const out = [...rows];
        out.splice(at, 0, ptr);
        return out.join('');
    }

    tlWhereHtml(l) {
        return `<div class="epi-tl-where">${this.statusRows(l, { compact: true })}</div>`;
    }

    // 按写信人 / 收信人 / 通信双方分类：一封信属于哪几组（同一个人的别名算一组）
    groupsOf(l, gb) {
        const canon = n => (findPerson(this.archive, n)?.name || String(n || '').trim());
        if (gb === 'author') return [canon(l.author) || '（没写写信人）'];
        if (gb === 'recipient') return l.recipients.length ? l.recipients.map(canon) : ['（没写收信人）'];
        if (gb === 'pair') {
            const a = canon(l.author);
            return (l.recipients.length ? l.recipients : ['？']).map(r => [a || '？', canon(r)].sort((x, y) => x.localeCompare(y, 'zh')).join(' ⇄ '));
        }
        return [];
    }

    personGroups(gb) {
        const m = new Map();
        for (const l of this.viewLetters()) for (const g of new Set(this.groupsOf(l, gb))) m.set(g, (m.get(g) || 0) + 1);
        return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
    }

    // ---------- 角色卡 ----------
    // 看哪张角色卡的信：here 当前角色卡 | all 所有 | none 没归属的 | 其他卡的 key
    scopeView() {
        const sc = this.hooks.getScope?.();
        if (!sc) return 'all';
        return this.scopeSel || 'here';
    }

    inView(l) {
        const sc = this.hooks.getScope?.();
        const v = this.scopeView();
        if (v === 'all') return true;
        if (v === 'none') return !l.scope;
        if (v === 'here') return !!sc && l.scope === sc.key;
        return l.scope === v;
    }

    // 还没送到：写好没寄、在路上、在转交人那里（草稿不算）
    isPending(l) { return !isNote(l) && ['unsent', 'transit', 'atVia'].includes(deliveryState(l)); }

    // 信件页 / 时间线：全部 · 只看信 · 只看纸条
    kindView() { const k = this.hooks.getSettings().listKind; return k === 'letter' || k === 'note' ? k : ''; }
    kindOk(l) { const k = this.kindView(); return !k || (k === 'note' ? isNote(l) : !isNote(l)); }
    kindTabs() {
        const all = this.viewLetters();
        const n = all.filter(isNote).length;
        const k = this.kindView();
        const tab = (v, label, c) => `<button class="epi-kind-tab ${k === v ? 'active' : ''}" data-act="kind-view" data-kind="${v}">${label} <span>${c}</span></button>`;
        return `<div class="epi-kind-tabs">${tab('', '全部', all.length)}${tab('letter', '✉ 信', all.length - n)}${tab('note', '🗒 便条 / 纸条', n)}</div>`;
    }

    viewLetters() { return Object.values(this.archive.letters).filter(l => this.inView(l)); }
    scopedArchive() { return { ...this.archive, letters: Object.fromEntries(this.viewLetters().map(l => [l.id, l])) }; }

    // 档案里有哪些角色卡（按信的数量）
    scopeList() {
        const m = new Map();
        for (const l of Object.values(this.archive.letters)) {
            const k = l.scope || '';
            const cur = m.get(k) || { key: k, name: l.scopeName || '', n: 0 };
            cur.n++;
            if (!cur.name && l.scopeName) cur.name = l.scopeName;
            m.set(k, cur);
        }
        return [...m.values()].sort((a, b) => b.n - a.n);
    }

    scopeBar() {
        const sc = this.hooks.getScope?.();
        if (!sc) return '';
        const v = this.scopeView();
        const list = this.scopeList();
        const hereN = list.find(x => x.key === sc.key)?.n || 0;
        const none = list.find(x => x.key === '')?.n || 0;
        const others = list.filter(x => x.key && x.key !== sc.key);
        const opt = (val, text) => `<option value="${esc(val)}" ${v === val ? 'selected' : ''}>${esc(text)}</option>`;
        return `<div class="epi-scopebar">
            <label>🎭 角色卡<select class="text_pole" data-act="scope-pick">
                ${opt('here', `当前：${sc.name}（${hereN} 封）`)}
                ${others.map(x => opt(x.key, `${x.name || x.key}（${x.n} 封）`)).join('')}
                ${none ? opt('none', `还没归属的旧信（${none} 封）`) : ''}
                ${opt('all', `所有角色卡（${Object.keys(this.archive.letters).length} 封）`)}
            </select></label>
            ${v !== 'here' && v !== 'all' ? `<span class="epi-scope-tools">
                <button class="menu_button" data-act="scope-adopt-all" title="这些信都归给当前角色卡，在这里生效">全部归给「${esc(sc.name)}」</button>
                <button class="menu_button epi-danger" data-act="scope-delete-all" title="删掉这些信（会先自动备份）">全部删除</button>
            </span>` : ''}
            ${v === 'here' && none ? `<span class="epi-muted">还有 ${none} 封以前的信没分给角色卡，不在这里显示、也不会生效。<a href="#" data-act="scope-show-none">看看</a></span>` : ''}
        </div>`;
    }

    // 信件列表的排序（记在设置里，下次打开还是这样）
    sortKey() { return this.hooks.getSettings().listSort || 'code'; }
    sortDesc() { return !!this.hooks.getSettings().listSortDesc; }

    letterSorter() {
        const key = this.sortKey();
        const dir = this.sortDesc() ? -1 : 1;
        const nat = (x, y) => String(x || '').localeCompare(String(y || ''), 'zh', { numeric: true });
        // 没有的排在最后（不管正序倒序）
        const last = (x, y, f) => (!x && !y ? 0 : !x ? 1 : !y ? -1 : f(x, y) * dir);
        const dateOf = l => l.writtenAt || (l.events || []).map(e => e.date).filter(Boolean).sort()[0] || '';
        const by = {
            // 【信2】排在【信10】前面；自己起的暗号（如【星夜】）排在编号暗号后面
            code: (a, b) => last(a.code, b.code, (x, y) => {
                const nx = /^【([信条])(\d+)】$/.exec(x), ny = /^【([信条])(\d+)】$/.exec(y);
                if (nx && ny) return nx[1] !== ny[1] ? (nx[1] === '信' ? -1 : 1) : Number(nx[2]) - Number(ny[2]);
                if (nx || ny) return nx ? -1 : 1;
                return nat(x, y);
            }),
            date: (a, b) => last(dateOf(a), dateOf(b), nat),
            updated: (a, b) => last(a.updatedAt, b.updatedAt, nat),
            author: (a, b) => last(a.author, b.author, nat),
        }[key] || (() => 0);
        return (a, b) => by(a, b) || nat(a.id, b.id);
    }

    // 文件夹下拉框
    folderOptions(cur) {
        const fs = folderList(this.archive);
        return `<option value="" ${cur === '' ? 'selected' : ''}>📂 未分类</option>${fs.map(f => `<option value="${esc(f)}" ${cur === f ? 'selected' : ''}>📁 ${esc(f)}</option>`).join('')}<option value="__new__">＋ 新建文件夹…</option>`;
    }

    askFolderName(def = '') {
        const v = prompt('文件夹叫什么？', def);
        if (v === null) return null;
        const n = addFolder(this.archive, v);
        if (!n) { toastr?.warning('名字不能是空的'); return null; }
        return n;
    }

    // 写新信：先选以谁的身份写、写给谁，再进信纸
    renderNewLetterChooser() {
        const names = this.nameOptions();
        const me = this.hooks.getUserName?.() || '';
        const nl = this.nl || (this.nl = { author: this.lastNew?.author ?? me, recipients: this.lastNew?.recipients ?? [], folder: this.folder || this.lastNew?.folder || '', baseFolder: this.folder || this.lastNew?.folder || '' }); // 收信人不默认填角色名，自己选
        // 文件夹没自己挑过：跟这两人上一封信放一起（选了写信人和收信人以后自动换）
        if (!nl.folderTouched) nl.folder = this.autoFolderFor({ kind: nl.kind, author: nl.author, recipients: nl.recipients }) || nl.baseFolder || '';
        const chip = (n, on, act) => `<button class="epi-pick ${on ? 'active' : ''}" data-act="${act}" data-name="${esc(n)}">${esc(n)}${n === me ? ' <span class="epi-muted">（你）</span>' : ''}</button>`;
        // 最近的通信组合：点一下直接开写
        const seen = new Map();
        for (const l of this.viewLetters().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))) {
            const k = `${l.author}\u0001${l.recipients.join('、')}`;
            if (l.author && l.recipients.length && !seen.has(k)) seen.set(k, { a: l.author, r: l.recipients });
            if (seen.size >= 6) break;
        }
        const nk = nl.kind === 'note' ? 'note' : 'letter';
        return `<div class="epi-newletter">
            <h3>✎ 写一封新信 / 一张纸条</h3>
            <div class="epi-nl-row"><span class="epi-nl-k">写什么</span>
                <div class="epi-nl-chips">
                    <button class="epi-pick ${nk === 'letter' ? 'active' : ''}" data-act="nl-kind" data-kind="letter" title="装进信封、封口、寄出去的信">✉ 信</button>
                    <button class="epi-pick ${nk === 'note' ? 'active' : ''}" data-act="nl-kind" data-kind="note" title="没有信封、火漆和邮票：当面递过去、夹在门缝里、压在杯子底下">🗒 便条 / 纸条</button>
                    <button class="epi-pick" data-act="ms-new" title="${esc(this.manuscriptTip())}">📝 写稿</button>
                    <button class="epi-pick" data-act="ms-import" title="可以一次选很多个 .txt（按住 Ctrl 或 Shift 多选），每个都按“写稿”的设定直接存好；也可以把 txt 文件拖进信件列表。只选一个时会先打开让你看一眼">📄 导入 txt 稿件（可多选）</button>
                </div></div>
            ${seen.size ? `<div class="epi-nl-row"><span class="epi-nl-k">接着写</span><div class="epi-nl-chips">${[...seen.values()].map(x => `<button class="epi-pick epi-pick-pair" data-act="nl-pair" data-a="${esc(x.a)}" data-r="${esc(x.r.join('、'))}">${esc(x.a)} → ${esc(x.r.join('、'))}</button>`).join('')}</div></div>` : ''}
            <div class="epi-nl-row"><span class="epi-nl-k">以谁的身份写</span>
                <div class="epi-nl-chips">${names.map(n => chip(n, nl.author === n, 'nl-author')).join('')}
                    <input class="text_pole epi-nl-input" id="epi-nl-author" value="${esc(names.includes(nl.author) ? '' : nl.author)}" placeholder="其他人…"></div></div>
            <div class="epi-nl-row"><span class="epi-nl-k">写给谁<br><span class="epi-muted">（可多选）</span></span>
                <div class="epi-nl-chips">${names.map(n => chip(n, nl.recipients.includes(n), 'nl-rcpt')).join('')}
                    <input class="text_pole epi-nl-input" id="epi-nl-rcpt" value="${esc(nl.recipients.filter(r => !names.includes(r)).join('、'))}" placeholder="其他人…"></div></div>
            <div class="epi-nl-row"><span class="epi-nl-k">放进文件夹</span><select class="text_pole epi-nl-folder" id="epi-nl-folder">${this.folderOptions(nl.folder || '')}</select></div>
            <div class="epi-nl-go">
                <button class="menu_button epi-primary" data-act="nl-go">${nk === 'note' ? '🗒 ' : ''}开始写：${esc(nl.author || '？')} → ${esc(nl.recipients.join('、') || '？')}</button>
                <a href="#" data-act="nl-skip">先空着，直接写</a>
            </div>
        </div>`;
    }

    // 选择页里自己打的名字、选的文件夹，先记下来
    nlSync() {
        if (!this.nl) return;
        const a = this.root.querySelector('#epi-nl-author')?.value.trim();
        const r = parseNames(this.root.querySelector('#epi-nl-rcpt')?.value || '');
        const names = this.nameOptions();
        if (a) this.nl.author = a;
        else if (!names.includes(this.nl.author)) this.nl.author = ''; // 打的名字删掉了
        // 点选的 + 打的（打的名字就算和按钮重名也算上）
        this.nl.recipients = [...new Set([...this.nl.recipients.filter(x => names.includes(x)), ...r])];
        const f = this.root.querySelector('#epi-nl-folder')?.value;
        if (f != null && f !== '__new__') this.nl.folder = f;
    }

    // 写过信、收过信的人（按出现次数排），给信头的“选”用
    nameOptions() {
        const count = new Map();
        const add = (n, w = 1) => { const k = String(n || '').trim(); if (k) count.set(k, (count.get(k) || 0) + w); };
        for (const l of this.viewLetters()) {
            add(l.author, 2);
            for (const r of l.recipients || []) add(r, 2);
            if (l.delivery?.via) add(l.delivery.via);
        }
        for (const p of this.archive.people) add(p.name);
        add(this.hooks.getUserName?.());
        add(this.hooks.getCharName?.());
        return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 40);
    }

    // 两件事分开显示：寄送到哪一步 / 信在谁手里（各自点“改”）
    statusRows(l, { compact = false } = {}) {
        const w = whereNow(l);
        const sug = l.whereabouts?.suggest;
        const whereRow = `<div class="epi-st-row"><span class="epi-st-k">📍 信在谁手里</span><span class="epi-st-v">${w ? esc(whereText(w)) : '<span class="epi-muted">没记</span>'}</span><a href="#" class="epi-st-edit" data-act="where-edit" data-id="${esc(l.id)}">${this.inlineEdit?.id === l.id && this.inlineEdit.kind === 'where' ? '收起' : '改'} ▾</a></div>
               ${sug ? `<div class="epi-st-sug">AI 觉得：${esc(whereText(sug))}${sug.mes != null ? `<span class="epi-muted">（第 ${esc(sug.mes)} 层）</span>` : ''} <a href="#" data-act="where-accept" data-id="${esc(l.id)}">采用</a> · <a href="#" data-act="where-dismiss" data-id="${esc(l.id)}">忽略</a></div>` : ''}`;
        const floors = this.hooks.getCodeFloors?.(l.id) || [];
        const codeRow = floors.length ? `<div class="epi-st-row"><span class="epi-st-k">🔑 暗号出现</span><span class="epi-st-v">${floors.slice(-8).map(f => `第 ${f} 层`).join('、')}${floors.length > 8 ? ` 等 ${floors.length} 处` : ''}</span></div>` : '';
        // 便条没有“寄送”和“回信”：只记在谁手里
        if (isNote(l)) return `${codeRow}${whereRow.replace('📍 信在谁手里', `📍 ${esc(noteWord(l))}在谁手里`)}${this.inlineFor(l, 'where')}`;
        return `${codeRow}${this.replyRow(l)}<div class="epi-st-row"><span class="epi-st-k">📮 寄送</span><span class="epi-st-v">${esc(deliveryText(l).replace(/^\S+\s/, ''))}</span><a href="#" class="epi-st-edit" data-act="delivery-edit" data-id="${esc(l.id)}">${this.inlineEdit?.id === l.id && this.inlineEdit.kind === 'dv' ? '收起' : '改'} ▾</a></div>${this.inlineFor(l, 'dv')}${whereRow}${this.inlineFor(l, 'where')}`;
    }

    // 有没有收到回信：一行，直接点选（不弹窗）
    replyRow(l) {
        if (l.status === 'draft' || isNote(l)) return '';
        const r = replyInfo(this.scopedArchive(), l);
        const opt = (v, label, title) => `<button class="epi-rp-opt ${l.replied === v ? 'on' : ''}" data-act="replied-set" data-id="${esc(l.id)}" data-v="${v}" title="${esc(title)}">${label}</button>`;
        return `<div class="epi-st-row epi-rp-row"><span class="epi-st-k">↩ 回信</span><span class="epi-st-v">${esc(r.text.replace(/^\S+\s/, ''))}${r.auto ? ' <span class="epi-muted">（按信件推算，可以自己改）</span>' : ''}</span>
            <span class="epi-rp-opts">${opt('yes', '已收到', '对方已经回信了（不管档案里有没有那封回信）')}${opt('no', '没收到', '还在等回信')}${opt('none', '不用回', '这封信不需要回（通知、便条、最后一封……）')}${l.replied ? `<button class="epi-rp-opt" data-act="replied-set" data-id="${esc(l.id)}" data-v="" title="不自己定了，交给书信簿按信件推算">↺ 自动</button>` : ''}</span></div>`;
    }

    // 在等对方回信：已经送到（或寄出了没记送到），还没收到回信
    isAwaiting(l) {
        if (isNote(l)) return false; // 便条不等回信
        return l.status !== 'draft' && deliveryState(l) === 'delivered' && replyInfo(this.scopedArchive(), l).state === 'no';
    }

    // 时间线里每封信下面：读过的人有什么反应（读信的记忆）
    tlMemoriesHtml(l, i) {
        const mems = l.memories || [];
        if (!mems.length) {
            if (!i.readers.length || l.shell) return '';
            return `<div class="epi-tl-nomem epi-muted">还没记下读后的反应 · <a href="#" data-act="tl-mem" data-id="${esc(l.id)}">去整理</a></div>`;
        }
        const open = this.tlOpen?.has(l.id) ? 'open' : '';
        return `<details class="epi-tl-mem" data-act="tl-mem-toggle" data-id="${esc(l.id)}" ${open}>
            <summary>🧠 读后的反应（${esc(mems.map(m => m.person).join('、'))}）</summary>
            ${mems.map(m => `<div class="epi-tl-mem-one">
                <div><b>${esc(m.person)}</b>${m.gist ? `：${esc(m.gist)}` : ''}</div>
                <div class="epi-tl-mem-text">${esc(m.text)}</div>
                ${this.memMetaHtml(l, m, { compact: true })}
            </div>`).join('')}
            <a href="#" class="epi-tl-mem-edit" data-act="tl-mem" data-id="${esc(l.id)}">改 / 补充</a>
        </details>`;
    }

    isSamePerson(x, y) {
        const n = s => String(s || '').trim().toLowerCase();
        const all = name => { const p = this.archive.people.find(q => [q.name, ...(q.aliases || [])].some(v => n(v) === n(name))); return p ? [p.name, ...(p.aliases || [])].map(n) : [n(name)]; };
        return all(x).includes(n(y));
    }

    // ================= 信件列表 =================

    renderList() {
        const q = this.search.trim().toLowerCase();
        const allFolders = folderList(this.archive);
        const inView = new Set(this.viewLetters().map(l => l.folder).filter(Boolean));
        const used = new Set(Object.values(this.archive.letters).map(l => l.folder).filter(Boolean));
        const folders = allFolders.filter(f => inView.has(f) || !used.has(f));
        if (this.folder && !folders.includes(this.folder)) this.folder = null;
        const gb = this.groupBy || 'folder';
        const fsel = gb === 'folder' ? this.folder : null;
        const gsel = gb !== 'folder' ? this.groupSel ?? null : null;
        const letters = this.viewLetters()
            .filter(l => this.kindOk(l))
            .filter(l => !this.onlyPending || this.isPending(l))
            .filter(l => !this.onlyAwaiting || this.isAwaiting(l))
            .filter(l => fsel == null || (fsel === '' ? !l.folder : l.folder === fsel))
            .filter(l => gsel == null || this.groupsOf(l, gb).includes(gsel))
            .filter(l => !q || [l.id, l.title, l.author, ...l.recipients, ...l.tags, stripMarks(l.body)].join(' ').toLowerCase().includes(q))
            .sort(this.letterSorter());
        const ex = this.expert;

        const rows = letters.map(l => `
            <div class="epi-card">
                ${this.selectMode ? `<input type="checkbox" class="epi-sel" data-id="${esc(l.id)}" ${this.selected?.has(l.id) ? 'checked' : ''} title="勾选以后可以一起移到文件夹">` : ''}
                <div class="epi-card-main" data-act="read" data-id="${esc(l.id)}">
                    <div class="epi-card-top">
                        ${l.code ? `<button class="epi-chip epi-code" data-act="copy-code" data-code="${esc(l.code)}" title="点一下复制暗号">${esc(l.code)}</button>` : ''}
                        ${isNote(l) ? `<span class="epi-chip epi-note-chip" title="便条 / 纸条：没有信封">🗒 ${esc(noteWord(l))}</span>` : ''}
                        <b>${esc(l.author || '？')}${l.recipients.length ? ` → ${esc(l.recipients.join('、'))}` : ''}</b>
                        <span class="epi-muted">${esc(l.writtenAt || ((l.events || []).map(e => e.date).filter(Boolean).sort()[0] ? `剧情里 ${(l.events || []).map(e => e.date).filter(Boolean).sort()[0]}` : ''))}</span>
                        ${isNote(l) ? '' : this.quickDeliveryHtml(l)}
                        ${ex && l.delivery?.status === 'transit' ? `<span class="epi-chip epi-transit">📮 在途 · ${esc(this.etaText(l))}</span>` : ''}
                        ${ex && l.delivery?.status === 'arrived' ? `<span class="epi-chip epi-transit">📬 刚送到</span>` : ''}
                        ${ex ? this.viaChip(l) : ''}
                        ${l.shell ? '<span class="epi-chip epi-shell" title="剧情里已经有这封信了，正文还没写。点「编辑」写正文">📄 空壳 · 待写正文</span>' : ''}
                        ${l.inReplyTo ? `<span class="epi-chip">↩ 回信</span>` : ''}
                        ${this.quickReplyHtml(l)}
                        ${l.folder && fsel == null ? `<span class="epi-chip epi-folder-chip">📁 ${esc(l.folder)}</span>` : ''}
                        ${whereNow(l) ? `<span class="epi-chip epi-where-chip" title="信在谁手里">📍 ${esc(whereText(whereNow(l)).replace(/^\S+\s/, ''))}</span>` : ''}
                        ${l.whereabouts?.suggest ? '<span class="epi-chip" title="AI 从剧情里看出了信在哪，打开这封信确认">📍？待确认</span>' : ''}
                        ${l.memories?.length ? `<span class="epi-chip" title="读过的人记得什么">🧠 ${esc(l.memories.map(m => m.person).filter((x, i, a) => a.indexOf(x) === i).join('、'))}</span>` : ''}
                        ${ex ? `<span class="epi-muted">${esc(l.id)}</span>` : ''}
                        ${ex && l.authenticity !== 'original' ? `<span class="epi-chip">${esc(AUTHENTICITY[l.authenticity])}</span>` : ''}
                    </div>
                    ${l.envNote && !isNote(l) ? `<div class="epi-card-envnote" title="信封上写的话">✉ 「${esc(l.envNote)}」</div>` : ''}
                    ${l.blurb ? `<div class="epi-card-blurb" title="一句话简介：剧情里这样称呼这封信">💬 ${esc(l.blurb)}</div>` : ''}
                    <div class="epi-muted">${l.title ? `「${esc(l.title)}」 ` : ''}${l.shell ? '（正文还没写）' : esc(preview(l.body, 90))}</div>
                    ${ex && l.tags.length ? `<div class="epi-tags">${l.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
                </div>
                <div class="epi-card-actions">
                    ${ex && l.delivery?.status === 'transit' ? `<button class="menu_button" data-act="deliver-now" data-id="${esc(l.id)}" title="不等了，现在就送到">现在送达</button>` : ''}
                    ${ex && ['atVia', 'held', 'withheld'].includes(l.delivery?.status) && this.isMe(l.delivery.via) ? `<button class="menu_button" data-act="via-forward" data-id="${esc(l.id)}" title="${esc(l.delivery.via)} 改主意了，把信转交出去">让 ${esc(l.delivery.via)} 转交</button>` : ''}
                    <select class="text_pole epi-move" data-act="move-folder" data-id="${esc(l.id)}" title="放进哪个文件夹">${this.folderOptions(l.folder)}</select>
                    <button class="menu_button" data-act="edit" data-id="${esc(l.id)}">编辑</button>
                    <button class="menu_button" data-act="delete" data-id="${esc(l.id)}">删除</button>
                </div>
            </div>`).join('');
        const count = f => lettersInFolder(this.scopedArchive(), f).length;
        this.visibleIds = letters.map(l => l.id);
        const gtabs = `<div class="epi-groupby"><span class="epi-muted">分类：</span>${[['folder', '📁 文件夹'], ['author', '✍ 写信人'], ['recipient', '📬 收信人'], ['pair', '⇄ 通信双方']].map(([k, v]) => `<button class="epi-gb ${gb === k ? 'active' : ''}" data-act="group-by" data-g="${k}">${v}</button>`).join('')}</div>`;
        const pgroups = gb === 'folder' ? null : this.personGroups(gb);
        const fbar = gtabs + (pgroups ? `
            <div class="epi-folders">
                <button class="epi-folder ${gsel == null ? 'active' : ''}" data-act="group-pick" data-gv="*">全部 <span>${this.viewLetters().length}</span></button>
                ${pgroups.map(([g, n]) => `<button class="epi-folder ${gsel === g ? 'active' : ''}" data-act="group-pick" data-gv="${esc(g)}">${esc(g)} <span>${n}</span></button>`).join('')}
            </div>` : `
            <div class="epi-folders">
                <button class="epi-folder ${fsel == null ? 'active' : ''}" data-act="folder-pick" data-folder="*">全部 <span>${this.viewLetters().length}</span></button>
                ${folders.map(f => `<button class="epi-folder ${fsel === f ? 'active' : ''}" data-act="folder-pick" data-folder="${esc(f)}">📁 ${esc(f)} <span>${count(f)}</span></button>`).join('')}
                <button class="epi-folder ${fsel === '' ? 'active' : ''}" data-act="folder-pick" data-folder="">未分类 <span>${count('')}</span></button>
                <button class="epi-folder epi-folder-new" data-act="folder-new">＋ 新建文件夹</button>
            </div>`) + `
            ${gsel != null ? `<div class="epi-folder-tools"><b>${esc(gsel)}</b> · ${letters.length} 封
                <button class="menu_button epi-primary" data-act="folder-update" ${letters.length ? '' : 'disabled'}>🔄 更新这些信</button></div>` : ''}
            ${fsel != null ? `<div class="epi-folder-tools">
                <b>${fsel ? `📁 ${esc(fsel)}` : '未分类'}</b> · ${letters.length} 封
                <button class="menu_button epi-primary" data-act="folder-update" ${letters.length ? '' : 'disabled'} title="让 AI 看这些信在剧情里出现过的地方和最近的剧情：信送到了没有、哪天送到、谁读过；信在谁手里只给建议，等你采用">🔄 更新这个文件夹里的信</button>
                ${fsel ? `<button class="menu_button" data-act="folder-rename">重命名</button><button class="menu_button" data-act="folder-delete" title="删掉文件夹，里面的信回到“未分类”，信不会删">删除文件夹</button>` : ''}
            </div>` : ''}
            ${this.listResult ? `<div class="epi-tl-result"><button class="epi-tl-result-x" data-act="list-result-close" title="收起">✕</button>${this.listResult}</div>` : ''}`;

        this.listIds = letters.map(l => l.id); // 导出“列表里现在显示的”用
        return `
            ${this.kindTabs()}
            <div class="epi-toolbar">
                <button class="menu_button" data-act="new">${this.kindView() === 'note' ? '🗒 写新纸条' : '✎ 写新信'}</button>
                <button class="menu_button" data-act="ms-new" title="${esc(this.manuscriptTip())}">📝 写稿</button>
                <button class="menu_button" data-act="ms-import" title="可以一次选很多个 .txt（按住 Ctrl 或 Shift 多选），每个都按“写稿”的设定直接存好；也可以把 txt 文件拖进信件列表。只选一个时会先打开让你看一眼">📄 导入 txt 稿件（可多选）</button>
                <input type="file" id="epi-ms-file" accept=".txt,text/plain" multiple hidden>
                <button class="menu_button" data-act="import-open" title="把聊天里已经写出来的信，逐字存进档案">📥 从聊天记录找信</button>
                <input class="text_pole epi-search" data-act="search" placeholder="搜索人名、关键词、正文…" value="${esc(this.search)}">
                <span class="epi-muted">${letters.length} ${this.kindView() === 'note' ? '张' : '封'}</span>
                <select class="text_pole epi-sort" data-act="list-sort" title="排序">
                    ${[['code', '按暗号'], ['date', '按日期'], ['updated', '按最近修改'], ['author', '按写信人']].map(([k, v]) => `<option value="${k}" ${this.sortKey() === k ? 'selected' : ''}>${v}</option>`).join('')}
                </select>
                <button class="menu_button epi-sort-dir" data-act="list-sort-dir" title="${this.sortDesc() ? '现在是倒序，点一下改成正序' : '现在是正序，点一下改成倒序'}">${this.sortDesc() ? '↓ 倒序' : '↑ 正序'}</button>
                <button class="menu_button ${this.onlyPending ? 'epi-primary' : ''}" data-act="only-pending" title="只看还没送到的信：写好没寄、已寄出在路上、在转交人那里还没转交">📮 还没送到${(() => { const n = this.viewLetters().filter(l => this.isPending(l)).length; return n ? ` <span class="epi-badge">${n}</span>` : ''; })()}</button>
                <button class="menu_button ${this.onlyAwaiting ? 'epi-primary' : ''}" data-act="only-awaiting" title="只看已经送到、还在等对方回信的信（回信状态可以在每封信的“↩ 回信”那一行自己改）">⏳ 等回信${(() => { const n = this.viewLetters().filter(l => this.isAwaiting(l)).length; return n ? ` <span class="epi-badge">${n}</span>` : ''; })()}</button>
                <button class="menu_button ${this.selectMode ? 'epi-primary' : ''}" data-act="select-mode" title="勾选好几封信，一起移到文件夹">${this.selectMode ? '✓ 完成选择' : '☑ 批量选择'}</button>
                <button class="menu_button ${this.exportOpen ? 'epi-primary' : ''}" data-act="export-open" title="把信导出成 .md 或 .txt 文件">⬇ 导出</button>
            </div>
            ${this.exportOpen ? this.exportPanelHtml(letters) : ''}
            ${this.selectMode ? `<div class="epi-bulkbar">
                <span>已选 <b>${this.selected?.size || 0}</b> 封</span>
                <a href="#" data-act="select-all">全选这一页</a> · <a href="#" data-act="select-none">全不选</a>
                ${this.hooks.getScope?.() ? `<button class="menu_button" data-act="scope-adopt-sel" title="勾选的信归给当前角色卡">归给「${esc(this.hooks.getScope().name)}」</button>` : ''}
                <button class="menu_button epi-danger" data-act="delete-sel">删除勾选的</button>
                <select class="text_pole epi-move-bulk" data-act="move-bulk" title="把勾选的信一起移到文件夹"><option value="__none__">移到文件夹…</option>${this.folderOptions(null).replace(' selected', '')}</select>
            </div>` : ''}
            ${this.scopeBar()}
            ${fbar}
            ${rows || '<div class="epi-empty">还没有信件。点「写新信」开始，或者把聊天里的信粘贴进来。</div>'}
            <div class="epi-muted epi-foot">${esc(this.store.statusText())}</div>`;
    }

    // ---------- 信件列表里直接改：寄到哪一步、有没有收到回信 ----------
    quickDeliveryHtml(l) {
        const cur = deliveryState(l);
        const opts = [['draft', '✎ 草稿'], ['unsent', '✉ 写好了，没寄'], ['transit', '📮 已寄出，在路上'], ['atVia', '🤝 在转交人那里'], ['delivered', '📬 已送到'], ['lost', '❓ 寄丢了']]
            .filter(([k]) => k !== 'atVia' || cur === 'atVia' || this.expert);
        return `<select class="epi-q epi-q-dv q-${cur}" data-act="q-dv" data-id="${esc(l.id)}" title="${esc(deliveryText(l))}（直接在这里改；详细的日期、转交人到信里改）">${opts.map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
    }

    quickReplyHtml(l) {
        // 送到了才谈得上回信；纸条没有回信
        if (isNote(l) || l.status === 'draft' || deliveryState(l) !== 'delivered') return '';
        const r = replyInfo(this.scopedArchive(), l);
        const auto = r.state === 'yes' ? '↩ 已收到回信' : r.state === 'none' ? '— 不用回信' : '⏳ 等回信';
        const opts = [['', `${auto}（自动）`], ['yes', '↩ 已收到回信'], ['no', '⏳ 等回信'], ['none', '— 不用回信']];
        const cls = (l.replied || r.state) === 'no' ? 'q-wait' : '';
        return `<select class="epi-q epi-q-rp ${cls}" data-act="q-rp" data-id="${esc(l.id)}" title="有没有收到回信（自动 = 按档案里的信推算）">${opts.map(([k, v]) => `<option value="${k}" ${k === (l.replied || '') ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
    }

    // ---------- 导出 ----------
    exportOpts() {
        const e = this.hooks.getSettings().export || {};
        return { format: e.format === 'txt' ? 'txt' : 'md', meta: e.meta !== false, memories: !!e.memories, story: !!e.story };
    }
    setExportOpt(k, v) {
        const s = this.hooks.getSettings();
        s.export = { ...(s.export || {}), [k]: v };
        this.hooks.saveSettings();
    }

    exportPanelHtml(letters) {
        const o = this.exportOpts();
        const nSel = this.selectMode ? (this.selected?.size || 0) : 0;
        const range = this.exportRange === 'sel' && nSel ? 'sel' : 'view';
        return `<div class="epi-inline epi-export">
            <div class="epi-row"><span>导出哪些：</span>
                <label class="checkbox_label"><input type="radio" name="epi-exp-range" data-exp="range" value="view" ${range === 'view' ? 'checked' : ''}> 列表里现在显示的（${letters.length} 封）</label>
                ${this.selectMode ? `<label class="checkbox_label"><input type="radio" name="epi-exp-range" data-exp="range" value="sel" ${range === 'sel' ? 'checked' : ''}> 勾选的（<span data-role="exp-sel-n">${nSel}</span> 封）</label>` : '<span class="epi-muted">（想挑几封：先点「☑ 批量选择」勾上）</span>'}
            </div>
            <div class="epi-row"><span>格式：</span>
                <label class="checkbox_label"><input type="radio" name="epi-exp-fmt" data-exp="format" value="md" ${o.format === 'md' ? 'checked' : ''}> Markdown（.md，保留加粗、划掉这些格式）</label>
                <label class="checkbox_label"><input type="radio" name="epi-exp-fmt" data-exp="format" value="txt" ${o.format === 'txt' ? 'checked' : ''}> 纯文本（.txt）</label>
            </div>
            <div class="epi-row"><span>附上：</span>
                <label class="checkbox_label"><input type="checkbox" data-exp="meta" ${o.meta ? 'checked' : ''}> 信头信息（写信人、日期、暗号、篇幅……）</label>
                <label class="checkbox_label"><input type="checkbox" data-exp="memories" ${o.memories ? 'checked' : ''}> 读后记忆</label>
                <label class="checkbox_label"><input type="checkbox" data-exp="story" ${o.story ? 'checked' : ''}> 经过（寄出、收到、读了）</label>
            </div>
            <div class="epi-inline-actions"><span class="epi-muted">按日期排好，放进一个文件。</span><button class="menu_button" data-act="export-open">取消</button><button class="menu_button epi-primary" data-act="export-run">⬇ 导出</button></div>
        </div>`;
    }

    // 把文字存成文件下载下来
    download(name, text, format) {
        const blob = new Blob([format === 'txt' ? `\ufeff${text}` : text], { type: format === 'txt' ? 'text/plain;charset=utf-8' : 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    exportLettersTo(letters, format, base) {
        if (!letters.length) { toastr?.info('没有要导出的信'); return; }
        const o = this.exportOpts();
        const s = this.hooks.getSettings();
        const text = exportLetters(letters, format, { title: base, meta: o.meta, memories: o.memories, story: o.story, pagesOpts: { capZh: s.pageCapZh, capLat: s.pageCapLat } });
        const name = exportFileName(letters.length === 1 ? `${letters[0].code || ''}_${letters[0].author || ''}_${(letters[0].recipients || []).join('、')}` : base, format);
        this.download(name, text, format);
        toastr?.success(`已导出 ${letters.length} 封 → ${name}`);
    }

    // ================= 写信页（文档式） =================

    // 新信的暗号：接着这两个人上一次用的那一套（【电学4】→【电学5】），没往来过就【信N】/【条N】
    autoCodeFor(d) {
        const recipients = Array.isArray(d.recipients) ? d.recipients : parseNames(d.recipients);
        return nextCode(this.archive, this.hooks.getScope?.()?.key ?? null, d.kind, { author: String(d.author || '').trim(), recipients });
    }

    // 这两人上一封信放在哪个文件夹（没有就 ''）
    autoFolderFor(d) {
        const recipients = Array.isArray(d.recipients) ? d.recipients : parseNames(d.recipients);
        return pairFolder(this.archive, this.hooks.getScope?.()?.key ?? null, d.kind, { author: String(d.author || '').trim(), recipients });
    }

    // 新信放进哪个文件夹：同一写信人写给同一收信人的上一封在哪儿就放哪儿；否则用 base（比如正在看的文件夹）
    setAutoFolder(d, base = '') {
        this.baseFolder = base || '';
        d.folder = this.autoFolderFor(d) || this.baseFolder;
        this.autoFolder = d.folder;
    }

    // 改了写信人 / 收信人：文件夹还是自动选的（你没自己改过），就跟着换
    refreshAutoFolder() {
        const d = this.draft;
        if (!d || !this.draftIsNew || this.autoFolder == null || (d.folder || '') !== this.autoFolder) return;
        const next = this.autoFolderFor(d) || this.baseFolder || '';
        if (next === d.folder) return;
        d.folder = this.autoFolder = next;
        const sel = this.body.querySelector('select[data-f="folder"]');
        if (sel) sel.innerHTML = this.folderOptions(next);
    }

    // 改了写信人 / 收信人：暗号还是自动编的（你没自己改过），就跟着换
    refreshAutoCode() {
        this.refreshAutoFolder();
        const d = this.draft;
        if (!d || !this.draftIsNew || !this.autoCode || d.code !== this.autoCode) return;
        const next = this.autoCodeFor(d);
        if (next === d.code) return;
        d.code = this.autoCode = next;
        const inp = this.body.querySelector('.epi-code-input');
        if (inp) inp.value = next;
    }

    startEdit(id, opts = {}) {
        this.boundLook = '';
        if (id) {
            this.draft = clone(this.archive.letters[id]);
            this.draftIsNew = false;
        } else {
            this.draft = normalizeLetter({
                id: '（新信件）',
                status: 'draft',
                author: opts.author ?? (this.hooks.getUserName() || ''),
                recipients: opts.recipients ?? [],
                writtenAt: this.expert ? (this.hooks.getStoryDate() || '') : '',
                folder: opts.folder ?? (this.folder || ''),
                kind: opts.kind === 'note' ? 'note' : 'letter',
                ...(this.hooks.scopeFields?.() || {}),
            }, '');
            // 沿用两人之前通信的地点和语言
            const g = guessHeadFromThread(this.archive, this.draft.author, this.draft.recipients[0]);
            for (const k of ['placeFrom', 'placeTo', 'language']) if (g[k]) this.draft[k] = g[k];
            this.applyAuthorHand(this.draft);
            this.draft.code = this.autoCode = this.autoCodeFor(this.draft);
            // 选择页里自己挑过文件夹就用挑的；否则跟这两人上一封信放一起
            if (opts.folderPicked) { this.autoFolder = null; } else this.setAutoFolder(this.draft, opts.folder ?? (this.folder || ''));
            this.draftIsNew = true;
        }
        // 信头：哪些是自动填的（AI 可以覆盖），哪些是用户自己改过的（不动）
        this.lhAuto = new Set(id || opts.manuscript ? [] : HEAD_FIELDS.filter(k => !(k === 'author' && opts.author) && !(k === 'recipients' && opts.recipients?.length)));
        this.lhAI = new Set();
        this.draftTravel = null;
        this.headFilled = false;
        this.draftDirty = false;
        this.fontTouched = false;
        this.presetLang = '';
        this.show('edit');
        if (!id && !opts.manuscript && this.hooks.hasChat() && this.hooks.getSettings().autoFill !== false) this.aiFillHead({ auto: true });
    }

    // ===== 写稿：纸条 · 稿纸 · 没有收信人 · 放进「文章」文件夹 =====
    manuscriptPreset() {
        const s = this.hooks.getSettings().manuscript || {};
        const folder = String(s.folder || '文章').trim() || '文章';
        let author = String(s.author || '').trim();
        if (!author) {
            // 没在设置里填：用这个文件夹里没写收信人的稿子最常见的写信人
            const n = {};
            for (const l of this.viewLetters()) if ((l.folder || '') === folder && !(l.recipients || []).length && l.author) n[l.author] = (n[l.author] || 0) + 1;
            author = Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || this.hooks.getUserName?.() || '';
        }
        return { author, folder, style: s.style || 'grid' };
    }

    manuscriptTip() {
        const p = this.manuscriptPreset();
        return `新建一份稿子：${(NOTE_STYLES[p.style] || NOTE_STYLES.grid).label}，写信人 ${p.author || '（你）'}，没有收信人，放进「${p.folder}」。在设置 → 写稿里可以改`;
    }

    // 按“写稿”的设定开一份新稿；body / title 来自导入的 txt
    startManuscript({ body = '', title = '' } = {}) {
        const p = this.manuscriptPreset();
        addFolder(this.archive, p.folder);
        this.draft = null; this.nl = null; this.draftDirty = false;
        this.closeReader?.();
        this.startEdit(null, { kind: 'note', author: p.author, recipients: [], folder: p.folder, folderPicked: true, manuscript: true });
        const d = this.draft;
        d.appearance = { ...(d.appearance || {}), noteStyle: p.style };
        d.recipients = [];
        d.folder = p.folder;
        if (title) d.title = title;
        if (body) { d.body = body; resegment(d); this.draftDirty = true; }
        this.show('edit');
    }

    // 读 txt：先按 UTF-8，认不出来再按 GBK（Windows 记事本的中文旧格式）
    async readTxt(file) {
        const buf = await file.arrayBuffer();
        let text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
        catch { try { text = new TextDecoder('gb18030').decode(buf); } catch { text = new TextDecoder('utf-8').decode(buf); } }
        return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    }

    // 导入稿件的暗号：【文件夹-文件名】，文件名去掉 @ 符号本身、再去掉 - 后面的部分、开头的笔名缩写字母（AA、EE）（“@@AA三名旅人之葬-独立评论.txt”→【文章-三名旅人之葬】）；重名就加 2、3……
    manuscriptCode(fileName, folder, taken = new Set()) {
        const base = String(fileName || '').replace(/\.txt$/i, '').replace(/[@＠]/g, '').split(/[\-－—]/)[0].replace(/[【】\[\]]/g, '').trim().replace(/^[A-Za-z]{1,4}\s*(?=[^\x00-\x7f])/, '') || '稿';
        const scope = this.hooks.getScope?.()?.key ?? null;
        for (const l of Object.values(this.archive.letters)) if (scope == null || (l.scope || '') === scope) taken.add(l.code);
        let code = `【${folder}-${base}】`;
        for (let i = 2; taken.has(code); i++) code = `【${folder}-${base}${i}】`;
        taken.add(code);
        return code;
    }

    async importManuscripts(files) {
        const list = [...(files || [])].filter(f => /\.txt$/i.test(f.name) || f.type === 'text/plain');
        if (!list.length) { toastr?.info('只能导入 .txt 文件'); return; }
        const titleOf = f => f.name.replace(/\.txt$/i, '').trim();
        if (list.length === 1) {
            if (this.draftDirty && !confirm('当前这封信有未保存的修改，放弃修改、导入这份稿子吗？')) return;
            const body = await this.readTxt(list[0]);
            if (!body.trim()) { toastr?.info('这个文件是空的'); return; }
            this.startManuscript({ body, title: titleOf(list[0]) });
            this.draft.code = this.manuscriptCode(list[0].name, this.manuscriptPreset().folder);
            this.autoCode = null; // 改写信人也不换掉这个暗号
            this.show('edit');
            toastr?.success('已经放进新稿里，看一眼再点保存', `导入「${titleOf(list[0])}」`);
            return;
        }
        // 好几个：直接一份份存好
        const p = this.manuscriptPreset();
        addFolder(this.archive, p.folder);
        let n = 0;
        const taken = new Set();
        for (const f of list) {
            const body = await this.readTxt(f);
            if (!body.trim()) continue;
            createLetter(this.archive, { ...(this.hooks.scopeFields?.() || {}), kind: 'note', status: this.expert ? 'draft' : 'unsent', author: p.author, recipients: [], folder: p.folder, title: titleOf(f), code: this.manuscriptCode(f.name, p.folder, taken), body, appearance: { noteStyle: p.style } });
            n++;
        }
        this.store.save();
        this.hooks.syncWorldBook?.();
        this.folder = p.folder;
        this.show('list');
        toastr?.success(`${n} 份稿子已存进「${p.folder}」`);
    }

    // 让 AI 根据剧情和正文填信头（写信人、收信人、日期、地点、语言），并估算路上几天。
    // 只覆盖空着的、自动填的、或者上次 AI 填的字段；用户自己改过的不动。
    async aiFillHead({ auto = false } = {}) {
        if (!this.hooks.aiOn()) { if (!auto) toastr?.info('AI 接口在设置的「总开关」里关掉了'); return; }
        const d = this.draft;
        if (!d || this.filling) return;
        this.filling = true;
        const btn = this.root.querySelector('[data-act="ai-fill"]');
        if (btn) { btn.disabled = true; btn.textContent = '✨ 填写中…'; }
        try {
            const chat = this.hooks.getChat().filter(m => m && !m.is_system && typeof m.mes === 'string').slice(-10);
            const recentChat = chat.map(m => `${m.name}：${String(m.mes).slice(0, 600)}`).join('\n');
            const rs = parseNames(d.recipients);
            const who = () => `${d.author}|${parseNames(d.recipients).join('、')}`;
            const asked = who();
            const thread = d.author && rs[0] ? threadBetween(this.archive, d.author, rs[0]).filter(l => l.id !== d.id).slice(-3)
                .map(l => `${l.writtenAt || '日期不详'}，${l.author} → ${l.recipients.join('、')}，${l.placeFrom || '?'} → ${l.placeTo || '?'}${l.language ? `，${l.language}` : ''}`) : [];
            const { system, prompt } = buildFillPrompt({
                draft: { ...d, recipients: rs },
                userName: this.hooks.getUserName(),
                charName: this.hooks.getCharName(),
                storyDate: this.hooks.getStoryDate(),
                recentChat,
                people: this.archive.people.map(p => p.name),
                thread,
            });
            const out = parseFill(await this.hooks.callAI(system, prompt, { kind: 'fill' }));
            if (!out) throw new Error('AI 没有给出能用的结果');
            if (this.draft !== d) return; // 已经换了一封信
            if (who() !== asked) {
                // 等待期间你改了写信人或收信人，AI 的地点和路程是按旧的推断的，不用了
                const note = this.root.querySelector('[data-role="fill-note"]');
                if (note) note.textContent = '你刚改了写信人或收信人，再点一次「✨ AI 填写」按新的来填';
                this.headFilled = false;
                return;
            }
            const filled = [];
            for (const k of HEAD_FIELDS) {
                if (!(k in out)) continue;
                if (k === 'writtenAt' && !this.expert) continue; // 简单模式不填日期，等剧情里信出现了再记
                const cur = k === 'recipients' ? parseNames(d[k]).join('、') : String(d[k] || '');
                const val = k === 'recipients' ? out[k].join('、') : out[k];
                const free = !cur || this.lhAuto.has(k) || this.lhAI.has(k);
                if (!free || cur === val) continue;
                d[k] = k === 'recipients' ? out[k] : val;
                this.lhAuto.delete(k);
                this.lhAI.add(k);
                filled.push(k);
                const inp = this.root.querySelector(`.epi-letterhead [data-f="${k}"]`);
                if (inp && inp !== document.activeElement) { inp.value = val; inp.classList.add('epi-lh-ai'); }
            }
            if (out.travelDays != null) this.draftTravel = out.travelDays;
            if (out.enclosures?.length && !d.enclosures.length) {
                d.enclosures = out.enclosures.map((x, k) => ({ ...normalizeEnclosure(x, k), id: `ENC${Date.now().toString(36)}${k}` }));
                filled.push('enclosures');
                const box = this.root.querySelector('.epi-enc');
                if (box) box.outerHTML = this.renderEnclosures(d);
            }
            this.headFilled = true;
            if (filled.includes('author') && !this.fontTouched) { this.applyAuthorHand(d); this.refreshPaper(); }
            if (filled.length) {
                this.setDirty();
                const note = this.root.querySelector('[data-role="fill-note"]');
                if (note) note.textContent = `标黄的是 AI 填的，可以直接改${out.travelDays != null ? `；估计路上要走 ${out.travelDays} 天` : ''}${out.note ? `。依据：${out.note}` : ''}`;
                if (!auto) toastr?.success('信头填好了，标黄的是 AI 填的，可以直接改');
            } else if (!auto) {
                toastr?.info('信头已经是 AI 认为对的了，没有改动');
            }
        } catch (e) {
            console.warn('[书信簿] 自动填写信头失败', e);
            if (!auto) toastr?.error('自动填写失败：' + (e.message || e));
        } finally {
            this.filling = false;
            const b = this.root.querySelector('[data-act="ai-fill"]');
            if (b) { b.disabled = false; b.textContent = '✨ AI 填写'; }
        }
    }

    // 正文渲染参数：手写随机感的种子和程度
    // 字数和换页
    pages(l) {
        const s = this.hooks.getSettings();
        return paginate(l, { capZh: s.pageCapZh, capLat: s.pageCapLat });
    }
    pageBreaksFor(l) {
        if (this.hooks.getSettings().pageBreaks === false) return [];
        const pg = this.pages(l);
        return pg.breaks.map(b => ({ ...b, label: sideLabel(b.side, pg.duplex) }));
    }
    countHtml(d) {
        const pg = this.pages(d);
        const n = charCount(d.body);
        const tip = `中文按字（含中文标点）、外文按词，两种语言分开算。张数只按这封信的主要语言（${pg.script === 'zh' ? '中文' : pg.latName}）估：括号里的另一种语言（比如外文信里的中文译文）当作注释，不占纸。一行约 ${pg.perLine} ${pg.unitName}、一面约 ${pg.lines} 行（字号、横竖版、纸条样子都会影响）；称呼、署名这种短行也占一整行。一面能写多少就在旁边「纸」那里改。`;
        return `<span title="${esc(tip)}">${pg.units ? esc(pagesText(pg, { note: isNote(d) })) : `${n} 字`}</span>`;
    }

    // 「纸」旁边：一面写多少。默认信纸改的是所有信的默认值；“自定义”改的是这一封
    capHtml(d) {
        const a = d.appearance || {};
        const lay = pageLayout(d);
        const unit = lay.script === 'zh' ? '字' : '词';
        if (a.sheet === 'custom') return `一面 <input type="number" min="1" step="10" data-f="appearance.sheetCap" value="${a.sheetCap || ''}" placeholder="${lay.perSide}"> ${unit}`;
        if (a.sheet) return `<span class="epi-muted">一面约 ${lay.perSide} ${unit}</span>`;
        if (isNote(d)) return '';
        const s = this.hooks.getSettings();
        const key = lay.script === 'zh' ? 'pageCapZh' : 'pageCapLat';
        const auto = pageLayout(d, {}).perSide;
        return `<span title="所有用默认信纸的信都按这个算（${lay.script === 'zh' ? '中文信' : '外文信'}）。空着就按字号、横竖版自动估，现在约 ${auto} ${unit}。只想改这一封，在「纸」里选“自定义”。">一面约 <input type="number" min="0" step="10" class="epi-cap-def" data-capkey="${key}" value="${Number(s[key]) || ''}" placeholder="${auto}"> ${unit}</span>`;
    }

    // 阅读页：点张数，就地改纸张（不用进写信页）
    // 重新画阅读页，滚动位置不变
    reopenReader(id) {
        const box = this.root.querySelector('.epi-reader-wrap');
        const sc = box?.scrollTop || 0;
        this.openReader(id);
        const b2 = this.root.querySelector('.epi-reader-wrap');
        if (b2) b2.scrollTop = sc;
    }

    paperPanelHtml(l) {
        const a = l.appearance || {};
        const lay = this.pages(l);
        const unit = lay.script === 'zh' ? '字' : '词';
        const s = this.hooks.getSettings();
        const key = lay.script === 'zh' ? 'pageCapZh' : 'pageCapLat';
        const auto = pageLayout(l, {}).perSide;
        let cap;
        if (a.sheet === 'custom') cap = `<label title="只改这一封">这封信一面写 <input type="number" min="1" step="10" class="text_pole epi-pp-num" data-pp="sheetCap" data-id="${esc(l.id)}" value="${a.sheetCap || ''}" placeholder="${lay.perSide}"> ${unit}</label>`;
        else if (a.sheet) cap = `<span class="epi-muted">一面约 ${lay.perSide} ${unit}（按${esc(SHEETS[a.sheet]?.label || '')}的尺寸估）</span>`;
        else if (!isNote(l)) cap = `<label title="所有用默认信纸的${lay.script === 'zh' ? '中文' : '外文'}信都按这个算；空着就自动估（现在约 ${auto} ${unit}）。只想改这一封，在左边选“自定义”">默认信纸一面写 <input type="number" min="0" step="10" class="text_pole epi-pp-num" data-pp="cap" data-capkey="${key}" data-id="${esc(l.id)}" value="${Number(s[key]) || ''}" placeholder="${auto}"> ${unit}</label>`;
        else cap = `<span class="epi-muted">一面约 ${lay.perSide} ${unit}（按纸条样子估）</span>`;
        return `<div class="epi-paper-panel">
            <label>纸 <select class="text_pole" data-pp="sheet" data-id="${esc(l.id)}">${Object.entries(SHEETS).map(([k, v]) => `<option value="${k}" ${k === (a.sheet || '') ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
            ${cap}
            <label class="checkbox_label"><input type="checkbox" data-pp="duplex" data-id="${esc(l.id)}" ${a.duplex ? 'checked' : ''}> 正反面</label>
            <span class="epi-muted epi-pp-tip">一行约 ${lay.perLine} ${unit}、一面约 ${lay.lines} 行。夹在中间的译文不占纸。</span>
            <button class="menu_button epi-mini" data-act="paper-toggle" data-id="${esc(l.id)}">收起</button>
        </div>`;
    }

    renderOpts(letter) {
        return renderOptions(letter, findPerson(this.archive, letter.author), this.hooks.getSettings().jitter !== false);
    }

    // 写信人的人物档案里设了字迹，就用它
    // 按写信人套外观：TA 的字迹 + TA 绑定的款式。
    // 换了写信人、新的人没绑款式：上一个人的款式撤掉，回到默认样子
    applyAuthorHand(d) {
        const pack = personStyle(this.archive, d.author);
        // 只撤掉款式包管的那几项；纸条的样子、字号这些不动
        if (!pack && this.boundLook) { const def = normalizeLetter({}, '').appearance; d.appearance = { ...d.appearance, ...Object.fromEntries(STYLE_KEYS.map(k => [k, def[k]])) }; }
        const r = lookFor(this.archive, d.author, d.appearance, d.language);
        d.appearance = r.appearance;
        if (!String(d.language || '').trim() && r.language) d.language = r.language;
        this.boundLook = pack?.id || '';
    }

    // 回复一封信（用户自己写）
    startUserReply(originalId) {
        this.boundLook = '';
        const o = this.archive.letters[originalId];
        if (!o) return;
        this.draft = normalizeLetter({
            id: '（新信件）',
            status: 'draft',
            author: o.recipients[0] || this.hooks.getUserName() || '',
            recipients: [o.author],
            writtenAt: this.hooks.getStoryDate() || '',
            placeFrom: o.placeTo, placeTo: o.placeFrom,
            language: o.language,
            appearance: { ...o.appearance },
            inReplyTo: o.id,
            ...(this.hooks.scopeFields?.() || {}),
        }, '');
        this.applyAuthorHand(this.draft);
        this.draft.code = this.autoCode = this.autoCodeFor(this.draft); // 回信也接着两人之前那一套暗号
        this.setAutoFolder(this.draft, o.folder || ''); // 跟上一封放一起（没有就放原信那个文件夹）
        this.fontTouched = false;
        this.draftIsNew = true;
        this.draftDirty = false;
        this.closeReader();
        this.show('edit');
    }

    currentLang() {
        return this.presetLang || guessLang(this.draft?.language);
    }

    commitRaw(d) {
        for (const e of d.events) {
            if (typeof e.segments === 'string') {
                const s = e.segments.trim();
                if (!s || s === '全部') e.segments = null;
                else {
                    const ids = s.split(/[,，、\s]+/).map(x => parseInt(x.replace(/[§]/g, ''), 10))
                        .filter(n => n >= 1 && n <= d.segments.length)
                        .map(n => d.segments[n - 1].id);
                    e.segments = ids.length ? ids : null;
                }
            }
        }
        for (const seg of d.segments) {
            if (typeof seg.references === 'string') {
                seg.references = seg.references.split(/[,，、;\s]+/).filter(Boolean).map(ref => {
                    const m = ref.match(/^(LETTER-\d+)(?:§(\d+))?$/i);
                    if (!m) return null;
                    const target = this.archive.letters[m[1].toUpperCase()];
                    const segId = target && m[2] ? target.segments[parseInt(m[2], 10) - 1]?.id : null;
                    return { letter: m[1].toUpperCase(), segment: segId || null };
                }).filter(Boolean);
            }
            seg.tags = parseTags(seg.tags);
            seg.aiTags = parseTags(seg.aiTags);
        }
    }

    refSummary(refs) {
        if (typeof refs === 'string') return refs;
        return (refs || []).map(r => {
            const t = this.archive.letters[r.letter];
            const pos = t && r.segment ? segmentPosition(t, r.segment) : null;
            return pos ? `${r.letter}§${pos}` : r.letter;
        }).join(', ');
    }

    evSegText(d, ev) {
        if (typeof ev.segments === 'string') return ev.segments;
        if (!ev.segments) return '全部';
        return ev.segments.map(id => segmentPosition(d, id)).filter(Boolean).join(',');
    }

    presetSelect(pos, label) {
        const lang = this.currentLang();
        const list = allPresets(this.archive).filter(p => p.lang === lang && p.position === pos);
        if (!list.length) return '';
        return `<select class="epi-rsel" data-act="ins" title="插入${esc(label)}">
            <option value="">${esc(label)} ▾</option>
            ${list.map(p => `<option value="${esc(p.text)}" title="${esc([p.era, p.formality, p.relation, p.note].filter(Boolean).join(' · '))}">${esc(p.text.replace(/\n/g, ' ⏎ '))}　〔${esc(p.era || '')}〕</option>`).join('')}
        </select>`;
    }

    renderComposer() {
        const d = this.draft;
        if (!d) return this.renderNewLetterChooser();
        const ex = this.expert;
        const a = d.appearance;
        const saved = !this.draftIsNew;
        const orig = d.inReplyTo ? this.archive.letters[d.inReplyTo] : null;

        let banner = '';
        if (d.shell && !d.aiDraft) {
            banner = `<div class="epi-banner">📄 这是一封<b>空壳信</b>：剧情里已经有这封信了，正文还没写。直接在下面的信纸上写，保存就行，寄送状态（在谁手里、哪天送到）不会变。</div>`;
        } else if (d.aiDraft) {
            banner = `<div class="epi-banner">
                <div>这是 AI 按 <b>${esc(d.author)}</b> 的口吻代写的回信草稿。可以直接在信纸上修改。</div>
                <div class="epi-banner-actions">
                    <button class="menu_button" data-act="accept-reply">✓ 收下这封回信</button>
                    <button class="menu_button" data-act="regen-reply">↻ 重新写</button>
                    <button class="menu_button" data-act="discard-draft">丢弃</button>
                </div>
            </div>`;
        } else if (orig) {
            banner = `<div class="epi-banner epi-banner-soft">↩ 回复 <a href="#" data-act="read" data-id="${esc(orig.id)}">${esc(orig.author)} ${esc(orig.writtenAt)} 的来信</a></div>`;
        }

        const canAskReply = saved && !d.aiDraft && d.recipients.length > 0;
        const ribbon = `
            <div class="epi-ribbon">
                <div class="epi-rgroup">
                    <button class="epi-rbtn" data-act="new" title="另写一封新信（先选以谁的身份写、写给谁）">＋ 新信</button>
                    <button class="epi-rbtn epi-primary" data-act="save" title="保存（Ctrl+S）">💾 保存</button>
                    ${d.aiDraft || !ex ? '' : `<button class="epi-rbtn" data-act="send-open" title="把信寄出去：选择路上走多久，到了以后再切过去看收信反应">✉ 寄出</button>`}
                    ${canAskReply ? `<button class="epi-rbtn" data-act="reply-open" title="让收信人用自己的口吻写回信">↩ 让对方回信</button>` : ''}
                    <button class="epi-rbtn" data-act="preview" title="不用保存，先看看写好以后在信纸上的样子，还能回放封缄、拆信动画">👁 预览</button>
                    <button class="epi-rbtn" data-act="copy-text" title="把正文复制下来（不带格式记号）">📋 复制全文</button>
                    <button class="epi-rbtn" data-act="translate-open" title="把这封信翻译成另一种语言，比如中文草稿译成法语">🌐 翻译</button>
                </div>
                <div class="epi-rgroup">
                    <span class="epi-rlabel">插入</span>
                    ${this.presetSelect('salutation', '称呼')}
                    ${this.presetSelect('opening', '开头语')}
                    ${this.presetSelect('closing', '结尾祝语')}
                    ${this.presetSelect('signoff', '署名前')}
                    <button class="epi-rbtn" data-act="ins-dateline" title="按书信语言的习惯，插入“地点，日期”一行">日期行</button>
                    <button class="epi-rbtn" data-act="ins-ps" title="在光标处插入“又及 / P.S.”">附言</button>
                    <label class="epi-rinline" title="上面几个下拉菜单里列出哪种语言的套语">套语语言 <select class="epi-rsel" data-act="preset-lang">${options(LANGS, this.currentLang())}</select></label>
                </div>
                <div class="epi-rgroup epi-rgroup-fmt" title="先在信纸上选中几个字，再点按钮；再点一次就去掉。也可以直接打记号：**加粗**、~~划掉~~、++放大++、__下划线__">
                    <span class="epi-rlabel">格式</span>
                    <button class="epi-rbtn epi-fmt" data-act="fmt" data-mark="**" title="加粗（Ctrl+B）：**这样**"><b>粗</b></button>
                    <button class="epi-rbtn epi-fmt" data-act="fmt" data-mark="~~" title="划掉（Ctrl+D）：~~这样~~ —— 写错了划掉，但还看得见"><s>划</s></button>
                    <button class="epi-rbtn epi-fmt" data-act="fmt" data-mark="++" title="写得很大（Ctrl+↑）：++这样++"><span style="font-size:1.25em;line-height:1">大</span></button>
                    <button class="epi-rbtn epi-fmt" data-act="fmt" data-mark="__" title="在字下面画线（Ctrl+U）：__这样__"><u>线</u></button>
                </div>
                <div class="epi-rgroup epi-rgroup-zoom" title="写信时信纸上的字看起来多大。只影响你写信时看的效果，不改这封信的字号（信的字号在「外观与款式」里）">
                    <span class="epi-rlabel">编辑字号</span>
                    <button class="epi-rbtn" data-act="edit-zoom" data-step="-1" title="小一点">A−</button>
                    <span class="epi-zoom-val" data-role="zoom">${Math.round(this.editZoom() * 100)}%</span>
                    <button class="epi-rbtn" data-act="edit-zoom" data-step="1" title="大一点">A+</button>
                </div>
                <div class="epi-rgroup epi-rgroup-look">
                    <button class="epi-rbtn epi-primary" data-act="style-open" title="信纸、墨水、字迹、信封、封缄，以及一键套用的款式包">✦ 外观与款式</button>
                    <span class="epi-look-summary" data-role="look">${esc(this.lookSummary(a))}</span>
                </div>
            </div>`;

        const names = this.nameOptions();
        const pick = key => (names.length ? `<select class="epi-lh-pick" data-act="lh-pick" data-pick="${key}" title="${key === 'author' ? '从写过 / 收过信的人里选' : '从写过 / 收过信的人里选（可以选好几个）'}"><option value="">▾ 选</option>${names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select>` : '');
        const field = (key, label, value, placeholder, hint) => `
            <label class="epi-lh-field" title="${esc(hint)}">
                <span class="epi-lh-label">${label}</span>
                <input class="epi-lh-input ${this.lhAI?.has(key) ? 'epi-lh-ai' : ''}" data-f="${key}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${key === 'author' || key === 'recipients' ? 'list="epi-name-list"' : ''}>
                ${key === 'author' || key === 'recipients' ? pick(key) : ''}
            </label>`;
        const letterhead = `
            <div class="epi-letterhead">
                <div class="epi-lh-kind">
                    <span class="epi-lh-label">写的是</span>
                    <button class="epi-pick ${isNote(d) ? '' : 'active'}" data-act="kind-set" data-kind="letter">✉ 信</button>
                    <button class="epi-pick ${isNote(d) ? 'active' : ''}" data-act="kind-set" data-kind="note" title="没有信封、火漆、邮票">🗒 便条 / 纸条</button>
                    ${isNote(d) ? `<select class="epi-lh-input epi-note-style" data-f="appearance.noteStyle" title="纸条长什么样">${this.noteStyleOptions(d)}</select>` : ''}
                    ${isNote(d) && d.appearance.noteStyle === 'custom' ? this.noteCustomHtml(d, 'epi-lh-input') : ''}
                </div>
                ${field('author', '写信人', d.author, '谁写的', '写这封信的人。这个名字决定谁“知道”信的内容，也用来匹配人物档案里的字迹和文风。')}
                ${field('recipients', '收信人', asText(d.recipients), '多人用顿号分隔', '寄给谁。多人用顿号分隔。')}
                ${ex ? field('writtenAt', '写信日期', d.writtenAt, '如 1889-06-10', '故事里写这封信的日期。用来推算什么时候送到、谁在什么时候知道了内容。') : ''}
                <datalist id="epi-name-list">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
                ${field('placeFrom', '寄出地', d.placeFrom, '如 Paris', '从哪里寄出。会写在日期行和信封上。')}
                ${field('placeTo', '寄往地', d.placeTo, '如 Saint-Rémy', '寄到哪里。会写在信封的地址上。')}
                ${field('language', '书信语言', d.language, '留空 = 中文', '信实际用什么语言写。影响套语、日期写法、翻译和回信的语言。“法语（中文显示）”表示人物之间用法语通信，但纸上用中文写出来。')}
                <label class="epi-lh-field epi-lh-folder" title="放进哪个文件夹，方便整理和一起更新状态">
                    <span class="epi-lh-label">文件夹</span>
                    <select class="epi-lh-input" data-f="folder">${this.folderOptions(d.folder || '')}</select>
                </label>
                <div class="epi-lh-code">
                    <span class="epi-lh-label">暗号</span>
                    <input class="epi-lh-input epi-code-input" data-f="code" value="${esc(d.code)}" placeholder="如【信1】">
                    <button class="menu_button epi-mini" data-act="copy-code" data-code="${esc(d.code)}" title="复制暗号">复制</button>
                    <span class="epi-muted">在聊天里写上这个暗号（连括号一起），那一轮 AI 就会读到这封信。</span>
                </div>
                <div class="epi-lh-blurb">
                    <span class="epi-lh-label" title="剧情里的人提到这封信时怎么说。AI 会用这句话称呼信，不会把暗号写进剧情">一句话简介</span>
                    <input class="epi-lh-input epi-blurb-input ${d.blurbAuto ? 'epi-lh-ai' : ''}" data-f="blurb" value="${esc(d.blurb)}" placeholder="${esc(letterCallName({ ...d, blurb: '' }))}（空着就这样叫）">
                    <button class="menu_button epi-mini" data-act="blurb-ai" ${this.hooks.aiOn?.() ? '' : 'disabled title="AI 接口在设置里关掉了"'} title="让 AI 读正文，写一句“谁几月几日写的、说了什么的信”">${this.blurbBusy ? '✨ …' : '✨ AI 概括'}</button>
                    <span class="epi-muted">剧情里的人这样称呼这封信，AI 不会再把暗号写进剧情。${this.hooks.aiOn?.() ? '空着的话，保存后 AI 会自动写一句。' : ''}</span>
                </div>
                <label class="epi-lh-field epi-lh-imp" title="这封信有多重要：决定读信人记得多少、反应多大。空着就让 AI 按每个读信人自己判断">
                    <span class="epi-lh-label">分量</span>
                    <select class="epi-lh-input" data-f="importance">${Object.entries(IMPORTANCE).map(([k, v]) => `<option value="${k}" ${k === (d.importance || '') ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
                </label>
                <div class="epi-lh-envnote" ${isNote(d) ? 'hidden' : ''}>
                    <span class="epi-lh-label" title="写在信封正面的一句话：拆信之前就看得到">✉ 信封上写</span>
                    <input class="epi-lh-input epi-envnote-input" data-f="envNote" value="${esc(d.envNote)}" list="epi-envnote-list" maxlength="120" placeholder="比如：请在确认四下无人时再打开（可以不写）">
                    <datalist id="epi-envnote-list">${['亲启', '烦请亲手交到本人手中', '请在确认四下无人时再打开', '阅后请即焚毁', '请勿折叠，内有画稿', '急件', '若我未归，再拆此信', '请于生日那天再打开'].map(x => `<option value="${esc(x)}">`).join('')}</datalist>
                    <span class="epi-muted">拿到信的人拆开之前就会看到这句话，AI 会让 TA 对它有反应。</span>
                </div>
                <div class="epi-lh-fill">
                    <button class="menu_button" data-act="ai-fill" title="让 AI 根据最近的剧情和信的正文，填写信人、收信人、日期、地点和语言，并估算路上要走几天。你自己改过的格子不会被覆盖。">${this.filling ? '✨ 填写中…' : '✨ AI 填写'}</button>
                    <span class="epi-muted" data-role="fill-note">${this.lhAI?.size ? '标黄的是 AI 填的，可以直接改' : '不想自己填？写完正文点这里，AI 会根据剧情补全'}</span>
                </div>
            </div>`;

        const contrast = inkContrast(a);
        const page = `
            ${contrast < 4.5 ? `<div class="epi-banner epi-banner-soft">这支墨水在这种纸上颜色偏浅（对比度 ${contrast.toFixed(1)}），读起来会吃力。可以在「✦ 外观与款式」里换一支深一点的墨水。</div>` : ''}
            <div class="epi-desk">
                <div class="${esc(paperClasses(d))} epi-paper-edit" style="${esc(paperStyle(d))}">${paperLayer(d, hashSeed(d.id + d.author))}
                    <textarea class="epi-page" data-f="body" spellcheck="false" placeholder="在这里写信……&#10;&#10;空一行就是新的一段。上面的「插入」可以加称呼、结尾语和日期行；「格式」可以加粗、划掉、放大、画线。">${esc(d.body)}</textarea>
                </div>
            </div>
            ${this.renderEnclosures(d)}
            <div class="epi-docstatus">
                <span>${esc(STATUSES[d.status])}${d.delivery?.status === 'transit' ? `（在途，${esc(this.etaText(d))}）` : ''}</span>
                <span data-role="count">${this.countHtml(d)}</span>
                <label class="epi-sheet" title="纸有多大：一面能写多少字跟着变。A4、八开这些按纸的实际尺寸和字号估；稿纸这种按格数算的，选“自定义”，直接填一面多少字">纸
                    <select data-f="appearance.sheet">${Object.entries(SHEETS).map(([k, v]) => `<option value="${k}" ${k === (d.appearance.sheet || '') ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
                </label>
                <span class="epi-sheet" data-role="cap">${this.capHtml(d)}</span>
                <label class="epi-duplex" title="正反面都写：两面算一张纸"><input type="checkbox" data-f="appearance.duplex" ${d.appearance.duplex ? 'checked' : ''}> 正反面</label>
                ${ex ? `<span>${esc(d.id)}</span><span>${d.segments.length} 段</span>` : ''}
                <span data-role="dirty" class="epi-dirty">${this.draftDirty ? '● 未保存' : ''}</span>
            </div>`;

        return `<div class="epi-doc">${ribbon}${banner}${letterhead}${page}${ex ? this.renderExpertSections(d) : ''}</div>`;
    }

    renderExpertSections(d) {
        const storyDate = this.hooks.getStoryDate();
        const open = k => (this.openSections.has(k) ? 'open' : '');

        const segs = d.segments.map((s, i) => `
            <div class="epi-seg">
                <div class="epi-seg-head"><b>§${i + 1}</b><span class="epi-muted">${esc(preview(s.text, 80))}</span></div>
                <div class="epi-grid2">
                    <label>关键词<input class="text_pole" data-seg="${esc(s.id)}" data-sf="tags" value="${esc(asText(s.tags))}" placeholder="用逗号或顿号分隔"></label>
                    <label>AI 建议关键词<input class="text_pole" data-seg="${esc(s.id)}" data-sf="aiTags" value="${esc(asText(s.aiTags))}"></label>
                    <label>大意（转述时用）<input class="text_pole" data-seg="${esc(s.id)}" data-sf="summary" value="${esc(s.summary)}" placeholder="听人转述的角色只会知道这句"></label>
                    <label>回应的是<input class="text_pole" data-seg="${esc(s.id)}" data-sf="references" value="${esc(this.refSummary(s.references))}" placeholder="如 LETTER-0003§2"></label>
                </div>
            </div>`).join('');

        const evRows = d.events.map(ev => `
            <tr>
                <td><select class="text_pole" data-ev="${esc(ev.id)}" data-ef="type">${options(Object.fromEntries(Object.entries(EVENT_TYPES).map(([k, v]) => [k, v.label])), ev.type)}</select></td>
                <td><input class="text_pole" data-ev="${esc(ev.id)}" data-ef="who" value="${esc(ev.who)}" placeholder="谁"></td>
                <td><input class="text_pole" data-ev="${esc(ev.id)}" data-ef="date" value="${esc(ev.date)}" placeholder="日期"></td>
                <td><input class="text_pole" data-ev="${esc(ev.id)}" data-ef="segments" value="${esc(this.evSegText(d, ev))}" title="全部，或段落号如 3,4"></td>
                <td><input class="text_pole" data-ev="${esc(ev.id)}" data-ef="note" value="${esc(ev.to || ev.note)}" placeholder="${ev.type === 'forwarded' ? '转寄给谁' : '备注'}"></td>
                <td><button class="menu_button" data-act="ev-del" data-id="${esc(ev.id)}">✕</button></td>
            </tr>`).join('');

        let knowHtml = '';
        try {
            const tmp = clone(d);
            this.commitRaw(tmp);
            tmp.recipients = parseNames(tmp.recipients);
            knowHtml = knowledgeTable(this.archive, tmp, storyDate).map(row => {
                if (!row.exists) return `<li><b>${esc(row.name)}</b>：信还没写成</li>`;
                const full = tmp.segments.filter(s => row.segLevels[s.id] === 'full').map(s => segmentPosition(tmp, s.id));
                const sum = tmp.segments.filter(s => row.segLevels[s.id] === 'summary').map(s => segmentPosition(tmp, s.id));
                const parts = [];
                if (full.length) parts.push(full.length === tmp.segments.length ? '全文原文' : `原文 §${full.join(',')}`);
                if (sum.length) parts.push(`大意 §${sum.join(',')}`);
                if (!parts.length) parts.push(LEVEL_LABELS[row.letterLevel]);
                return `<li><b>${esc(row.name)}</b>：${esc(parts.join('；'))}</li>`;
            }).join('');
        } catch (e) { console.error(e); }

        return `
            <details class="epi-sec" data-sec="props" ${open('props')}><summary>其他属性</summary>
                <div class="epi-grid3">
                    <label>类型<select class="text_pole" data-f="kind">${options(KINDS, d.kind)}</select></label>
                    <label>状态<select class="text_pole" data-f="status">${options(STATUSES, d.status)}</select></label>
                    <label>真实性<select class="text_pole" data-f="authenticity">${options(AUTHENTICITY, d.authenticity)}</select></label>
                    <label>署名（只用于显示）<input class="text_pole" data-f="signature" value="${esc(d.signature)}"></label>
                    <label>标题/备忘<input class="text_pole" data-f="title" value="${esc(d.title)}"></label>
                    <label>整封信的关键词<input class="text_pole" data-f="tags" value="${esc(asText(d.tags))}"></label>
                    <label>回复的是哪封信<input class="text_pole" data-f="inReplyTo" value="${esc(d.inReplyTo)}" placeholder="LETTER-0003"></label>
                    <label>关联作品 ID（创作助手）<input class="text_pole" data-f="links.works" value="${esc(asText(d.links.works, ', '))}"></label>
                    <label>备注<input class="text_pole" data-f="notes" value="${esc(d.notes)}"></label>
                </div>
            </details>
            <details class="epi-sec" data-sec="segs" ${open('segs')}><summary>段落与关键词（${d.segments.length} 段）</summary>
                <div class="epi-toolbar">
                    <button class="menu_button" data-act="resplit">按正文重新分段</button>
                    <button class="menu_button" data-act="ai-analyze" title="调用当前 API，为每段建议关键词和大意">✨ AI 分析段落</button>
                </div>
                ${segs || '<div class="epi-muted">正文为空。</div>'}
            </details>
            <details class="epi-sec" data-sec="events" ${open('events')}><summary>流转记录（${d.events.length} 条）</summary>
                <div class="epi-muted">谁在什么时候收到、读过、听过、被转述过这封信。没有记录的人，AI 扮演时就不会知道信的内容。段落填「全部」或段落号（如 3,4）。</div>
                <div class="epi-table-wrap"><table class="epi-table">
                    <thead><tr><th>事件</th><th>谁</th><th>日期</th><th>段落</th><th>备注/转寄给</th><th></th></tr></thead>
                    <tbody>${evRows}</tbody>
                </table></div>
                <div class="epi-toolbar">
                    <button class="menu_button" data-act="ev-quick-sent">＋ 写信人寄出</button>
                    <button class="menu_button" data-act="ev-quick-read">＋ 收件人收到并阅读</button>
                    <button class="menu_button" data-act="ev-add">＋ 其他事件</button>
                </div>
            </details>
            <details class="epi-sec" data-sec="know" ${open('know')}><summary>知情一览</summary>
                <div class="epi-muted">按当前剧情日期：${esc(storyDate || '未设置，不按日期过滤')}</div>
                <ul class="epi-know">${knowHtml || '<li class="epi-muted">还没有相关人物</li>'}</ul>
            </details>`;
    }

    // 信纸按版式保持纸张比例（竖版约 1:1.41，横版约 1.41:1），字多了再往下长
    fitPage() {
        const ta = this.body.querySelector('.epi-page');
        const paper = this.body.querySelector('.epi-paper-edit');
        if (!ta || !paper) return;
        const cs = getComputedStyle(paper);
        const padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
        const NOTE_RATIO = { scrap: 0.45, sticky: 0.95, card: 0.62, folded: 0.8, grid: 0.75 };
        const sh = SHEETS[this.draft?.appearance?.sheet];
        const sheetRatio = sh?.w ? (paper.classList.contains('orient-landscape') ? sh.w / sh.h : sh.h / sh.w) : 0;
        const ratio = !isNote(this.draft) && sheetRatio ? sheetRatio : isNote(this.draft) ? (NOTE_RATIO[this.draft.appearance?.noteStyle === 'custom' ? this.draft.appearance?.noteBase : this.draft.appearance?.noteStyle] || 0.5) : paper.classList.contains('orient-landscape') ? 0.707 : 1.414;
        const minH = Math.max(isNote(this.draft) ? 120 : 260, paper.clientWidth * ratio - padV);
        // 量高度时会先把信纸缩回去，外面的滚动条会被顶回顶上 —— 先记住滚到哪了，量完放回去
        const scrollers = [];
        for (let el = ta.parentElement; el; el = el.parentElement) if (el.scrollTop) scrollers.push([el, el.scrollTop]);
        const winY = window.scrollY;
        const old = ta.style.height;
        ta.style.height = 'auto';
        const h = Math.max(ta.scrollHeight, minH) + 'px';
        ta.style.height = h === old ? old : h;
        for (const [el, y] of scrollers) el.scrollTop = y;
        if (window.scrollY !== winY) window.scrollTo(window.scrollX, winY);
    }

    // 打字 / 换行 / 粘贴后，让光标那一行留在看得见的地方
    keepCaretVisible() {
        const ta = this.body.querySelector('.epi-page');
        if (!ta || document.activeElement !== ta) return;
        const y = caretOffset(ta);
        if (y == null) return;
        const box = this.body.getBoundingClientRect();
        const top = ta.getBoundingClientRect().top + y.top;
        const bottom = top + y.height;
        const margin = Math.min(80, box.height / 4);
        if (bottom > box.bottom - margin) this.body.scrollTop += bottom - (box.bottom - margin);
        else if (top < box.top + margin) this.body.scrollTop -= (box.top + margin) - top;
    }

    setDirty() {
        this.draftDirty = true;
        const el = this.body.querySelector('[data-role="dirty"]');
        if (el) el.textContent = '● 未保存';
    }

    resplitDraft() {
        this.commitRaw(this.draft);
        resegment(this.draft);
    }

    // 保存草稿。返回保存后的信件
    saveDraft({ silent = false } = {}) {
        const d = this.draft;
        this.commitRaw(d);
        if (this.draftIsNew && !d.scope) Object.assign(d, this.hooks.scopeFields?.() || {}); // 新信记上当前角色卡
        resegment(d);
        d.links.works = parseTags(d.links.works);
        for (const e of d.events) if (e.type === 'forwarded' && !e.to) e.to = e.note;
        d.code = normalizeCode(d.code);
        d.autoFrom = null; // 你保存过了：换回复时不再撤掉
        // 简单模式没有“寄出”按钮：写好的信算“写好了，没寄”，等剧情里寄出 / 收到再由经过来改
        if (!this.expert && d.status === 'draft' && !d.aiDraft && String(d.body || '').trim()) d.status = 'unsent';
        const clash = d.code && Object.values(this.archive.letters).find(l => l.id !== d.id && l.code === d.code && (l.scope || '') === (d.scope || ''));
        if (clash) {
            toastr?.warning(`暗号 ${d.code} 已经给了 ${clash.author} → ${clash.recipients.join('、')} 那封信，这封换成了新的暗号`);
            d.code = '';
        }
        let letter;
        if (this.draftIsNew) {
            letter = createLetter(this.archive, { ...d, id: undefined });
        } else {
            if (!d.code) d.code = nextCode(this.archive, d.scope || '', d.kind, { author: d.author, recipients: d.recipients });
            // 你在写的时候，后台 AI 刚写好了简介：别用草稿里的旧简介盖掉它
            const stored = this.archive.letters[d.id];
            if (stored?.blurbAuto && stored.blurb && (!d.blurb || d.blurbAuto) && stored.blurbHash && stored.blurbHash !== (d.blurbHash || '')) Object.assign(d, { blurb: stored.blurb, blurbAuto: true, blurbHash: stored.blurbHash });
            letter = normalizeLetter(d, d.id);
            letter.updatedAt = new Date().toISOString();
            this.archive.letters[d.id] = letter;
        }
        this.store.save();
        this.draft = clone(letter);
        this.draftIsNew = false;
        this.draftDirty = false;
        if (!silent) toastr?.success('已保存');
        this.maybeAutoAnalyze(letter.id);
        // 没写简介（或者 AI 写的简介跟不上改过的正文）：后台让 AI 写一句
        this.hooks.autoBlurb?.(letter.id).then(b => {
            if (b && this.draft?.id === letter.id && !this.draftDirty) { this.draft.blurb = b; this.draft.blurbAuto = true; const inp = this.body.querySelector('[data-f="blurb"]'); if (inp && document.activeElement !== inp) { inp.value = b; inp.classList.add('epi-lh-ai'); } }
        });
        return letter;
    }

    // ================= 随信附上 =================

    renderEnclosures(d) {
        const list = d.enclosures || [];
        const kindOpts = Object.fromEntries(Object.entries(ENCLOSURE_KINDS).map(([k, v]) => [k, `${v.icon} ${v.label}`]));
        const others = this.viewLetters().filter(l => l.id !== d.id);
        const mentions = !list.length && extractEnclosures(d.body).length;
        const rows = list.map((e, i) => `
            <div class="epi-enc-row">
                <select class="text_pole epi-enc-kind" data-enc="${i}" data-ef="kind">${options(kindOpts, e.kind)}</select>
                ${e.kind === 'letter'
                    ? `<select class="text_pole" data-enc="${i}" data-ef="letterRef"><option value="">选一封档案里的信…</option>${others.map(l => `<option value="${esc(l.id)}" ${l.id === e.letterRef ? 'selected' : ''}>${esc(l.code || l.id)} ${esc(l.author)} → ${esc(l.recipients.join('、'))}${l.writtenAt ? ` · ${esc(l.writtenAt)}` : ''}</option>`).join('')}</select>`
                    : `<input class="text_pole" data-enc="${i}" data-ef="name" value="${esc(e.name)}" placeholder="是什么，如：五枚二十法郎金币、一张麦田速写">`}
                ${e.kind === 'money' ? `<input class="text_pole epi-enc-value" data-enc="${i}" data-ef="value" value="${esc(e.value)}" placeholder="金额，如 100 法郎">` : ''}
                <input class="text_pole" data-enc="${i}" data-ef="desc" value="${esc(e.desc)}" placeholder="样子 / 细节（可选）">
                <button class="menu_button epi-mini" data-act="enc-del" data-i="${i}" title="删掉这件">✕</button>
            </div>`).join('');
        return `
            <div class="epi-enc">
                <div class="epi-enc-head">
                    <b>📎 随信附上</b>
                    <span class="epi-muted">钱、礼物、速写、照片、压花、附页、另一封信……收信人拆信时会一起拿到，AI 也会知道。</span>
                </div>
                ${rows}
                <div class="epi-row">
                    <button class="menu_button epi-mini" data-act="enc-add">＋ 添加一件</button>
                    <button class="menu_button epi-mini" data-act="enc-detect" title="在正文里找“随信附上……”“另附……”“ci-joint……”这样的句子">从正文里找</button>
                    ${mentions ? '<span class="epi-warn">正文里提到了随信附上的东西，点「从正文里找」记下来。</span>' : ''}
                </div>
            </div>`;
    }

    // ================= 编辑时的字号 =================

    editZoom() {
        const z = Number(this.hooks.getSettings().editZoom);
        return z >= 0.5 && z <= 1.6 ? z : 0.9;
    }

    applyEditZoom() {
        this.root?.style.setProperty('--edit', String(this.editZoom()));
        const el = this.root?.querySelector('[data-role="zoom"]');
        if (el) el.textContent = `${Math.round(this.editZoom() * 100)}%`;
        this.fitPage?.();
    }

    stepEditZoom(step) {
        const z = Math.round(Math.min(1.6, Math.max(0.5, this.editZoom() + step * 0.1)) * 10) / 10;
        this.hooks.getSettings().editZoom = z;
        this.hooks.saveSettings();
        this.applyEditZoom();
    }

    // 复制暗号
    async copyPlain(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch { /* 复制不了就算了 */ }
            ta.remove();
            return ok;
        }
    }

    // 复制信的全文（不带格式记号；落款单独记着的也带上）
    async copyLetterText(l) {
        if (!l || !String(l.body || '').trim()) { toastr?.info('这封信还没有正文'); return; }
        let t = stripMarks(l.body).trim();
        if (l.signature && !t.endsWith(l.signature.trim())) t += `\n${l.signature.trim()}`;
        if (await this.copyPlain(t)) toastr?.success(`已复制全文（${charCount(t)} 字）`);
        else toastr?.error('复制失败，浏览器不让访问剪贴板');
    }

    async copyCode(code) {
        if (!code) { toastr?.info('这封信还没有暗号'); return; }
        try {
            await navigator.clipboard.writeText(code);
        } catch {
            const ta = document.createElement('textarea');
            ta.value = code;
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch { /* 复制不了就算了 */ }
            ta.remove();
        }
        toastr?.success(`已复制 ${code}。在聊天里写上它，那一轮 AI 就会读到这封信`);
    }

    // 简单模式下，保存后自动为没有关键词的段落生成关键词
    maybeAutoAnalyze(id) {
        if (!this.expert || !this.hooks.getSettings().autoKeywords || !this.hooks.aiOn()) return; // 关键词只在高级模式的自动注入里用
        const l = this.archive.letters[id];
        if (!l || l.aiDraft || !l.segments.length) return;
        const missing = l.segments.some(s => !s.tags.length && !s.aiTags.length);
        if (!missing) return;
        this.analyzeSegments(l, { quiet: true }).then(n => {
            if (!n) return;
            this.store.save();
            if (this.draft?.id === id && !this.draftDirty) this.draft = clone(this.archive.letters[id]);
        }).catch(e => console.warn('[书信簿] 自动关键词失败', e));
    }

    async analyzeSegments(l, { quiet = false } = {}) {
        const list = l.segments.map((s, i) => `§${i + 1}\n${s.text}`).join('\n\n');
        const system = '你是书信档案的整理助手。只按要求的格式输出，不要解释。';
        const prompt = `下面是一封信（写信人：${l.author || '未知'}，收件人：${asText(l.recipients) || '未知'}）的各个段落。
请为每一段给出 3 到 6 个检索关键词（人物、地点、物品、事件、情绪等，日后对话中提到这些词时要能找回这一段），再用一句话写出这一段的大意（用第三人称，例如“EE 说她担心文森特”）。
每段输出一行，格式严格如下：
§段落号 | 关键词1, 关键词2, 关键词3 | 大意

${list}`;
        const out = await this.hooks.generateRaw(prompt, system);
        let n = 0;
        for (const line of String(out || '').split('\n')) {
            const m = line.match(/§?\s*(\d+)\s*[|｜]\s*([^|｜]*)(?:[|｜]\s*(.*))?/);
            if (!m) continue;
            const seg = l.segments[parseInt(m[1], 10) - 1];
            if (!seg) continue;
            seg.aiTags = parseTags(m[2]);
            if (m[3] && !String(seg.summary || '').trim()) seg.summary = m[3].trim();
            n++;
        }
        if (!n && !quiet) console.log('[书信簿] AI 分析原始回复：', out);
        return n;
    }

    async aiAnalyzeDraft() {
        this.resplitDraft();
        if (!this.draft.segments.length) { toastr?.info('正文为空'); return; }
        const btn = this.body.querySelector('[data-act="ai-analyze"]');
        if (btn) { btn.disabled = true; btn.textContent = '分析中…'; }
        try {
            const n = await this.analyzeSegments(this.draft);
            if (!n) toastr?.warning('没能解析 AI 的回复，请看控制台');
            else toastr?.success(`已为 ${n} 段填入建议，请检查后保存`);
        } catch (e) {
            console.error(e);
            toastr?.error('AI 分析失败：' + (e.message || e));
        }
        this.openSections.add('segs');
        this.rerenderKeepScroll();
        this.setDirty();
    }

    newEventId() {
        let max = 0;
        for (const e of this.draft.events) {
            const n = parseInt(String(e.id).replace(/\D/g, ''), 10);
            if (n > max) max = n;
        }
        return `E${max + 1}`;
    }

    addEvent(partial) {
        this.draft.events.push({ id: this.newEventId(), type: 'read', who: '', date: '', segments: null, to: '', note: '', ...partial });
        this.setDirty();
    }

    insertAtCursor(text, { ownLine = false } = {}) {
        const ta = this.body.querySelector('.epi-page');
        if (!ta || !this.draft) return;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? start;
        let t = text;
        if (ownLine) {
            const before = ta.value.slice(0, start);
            if (before && !before.endsWith('\n')) t = '\n' + t;
            if (!ta.value.slice(end).startsWith('\n')) t = t + '\n';
        }
        ta.value = ta.value.slice(0, start) + t + ta.value.slice(end);
        ta.selectionStart = ta.selectionEnd = start + t.length;
        ta.focus();
        this.draft.body = ta.value;
        this.fitPage(); this.keepCaretVisible();
        this.updateCount();
        this.setDirty();
    }

    // 给选中的字加 / 去掉格式记号（**加粗**、~~划掉~~、++放大++、__下划线__）
    wrapMark(mark) {
        const ta = this.body.querySelector('.epi-page');
        if (!ta || !this.draft || !MARKS[mark]) return;
        const v = ta.value;
        let s = ta.selectionStart ?? v.length, e = ta.selectionEnd ?? s;
        // 选区两头的空白不算
        while (s < e && /\s/.test(v[s])) s++;
        while (e > s && /\s/.test(v[e - 1])) e--;
        const n = mark.length;
        const sel = v.slice(s, e);
        let out, ns, ne;
        const inner0 = sel.slice(n, -n);
        if (sel.length > 2 * n && sel.startsWith(mark) && sel.endsWith(mark) && !inner0.includes(mark) && !inner0.includes('\n')) {
            // 选中的正好是一段带记号的字：去掉
            out = v.slice(0, s) + inner0 + v.slice(e); ns = s; ne = s + inner0.length;
        } else if (s >= n && v.slice(s - n, s) === mark && v.slice(e, e + n) === mark && !sel.includes(mark) && !sel.includes('\n')) {
            // 记号在选区外面一圈：去掉
            out = v.slice(0, s - n) + sel + v.slice(e + n); ns = s - n; ne = e - n;
        } else if (sel.includes('\n')) {
            // 选了好几行：每一行分别加，不把段落并成一行
            const wrapped = sel.split('\n').map(line => {
                const m = line.match(/^(\s*)(.*?)(\s*)$/);
                return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : line;
            }).join('\n');
            out = v.slice(0, s) + wrapped + v.slice(e); ns = s; ne = s + wrapped.length;
        } else {
            const inner = sel || '这里的字';
            out = v.slice(0, s) + mark + inner + mark + v.slice(e); ns = s + n; ne = ns + inner.length;
        }
        ta.value = out;
        ta.focus();
        ta.selectionStart = ns; ta.selectionEnd = ne;
        this.draft.body = ta.value;
        this.fitPage(); this.keepCaretVisible();
        this.updateCount();
        this.setDirty();
    }

    updateCount({ cap = true } = {}) {
        const el = this.body.querySelector('[data-role="count"]');
        if (el) el.innerHTML = this.countHtml(this.draft);
        const c = cap && this.body.querySelector('[data-role="cap"]');
        if (c && !c.contains(document.activeElement)) c.innerHTML = this.capHtml(this.draft);
    }

    // ================= 寄出 =================

    // 送达方式的表单（寄信和收下回信共用）
    deliveryFields(prefix, { base, arrival, floors, mode, via = null }) {
        const hasChat = this.hooks.hasChat();
        const viaBox = via === null ? '' : `
            <details class="epi-via-box" ${via ? 'open' : ''}>
                <summary>🤝 托人转交（可选）</summary>
                <div class="epi-via-fields">
                    <label>转交人<input class="text_pole" id="${prefix}-via" value="${esc(via)}" placeholder="留空 = 直接寄给收信人"></label>
                    <label>转交人拿到以后，再过<span class="epi-row"><input class="text_pole epi-num" id="${prefix}-leg" type="number" min="0" max="500" value="1"><span>天（按楼层送达时是“层”）送到收信人手里</span></span></label>
                    <label>希望收信人最晚哪天收到（可选，按剧情日期送达时用）<input class="text_pole" id="${prefix}-target" placeholder="如 1889-06-20；留空 = 不设期限"></label>
                    <div class="epi-via-plan epi-muted" data-role="via-plan" data-prefix="${prefix}"></div>
                    <small class="epi-muted">信先送到转交人手里。之后拆不拆、看不看、交不交，都由转交人自己决定：转交人是角色的话，切过去看那边的剧情，书信簿会照角色的做法处理；转交人是你的话，在右下角信箱里自己选。转交人没拆的话，只知道有这封信，不知道内容。</small>
                </div>
            </details>`;
        const quick = base ? [1, 3, 7, 14].map(n => `<button class="menu_button epi-mini" data-act="days" data-target="#${prefix}-arrival" data-base="${esc(base)}" data-days="${n}">+${n === 7 ? '1周' : n === 14 ? '2周' : n + '天'}</button>`).join('') : '';
        return `
            <div class="epi-choice">
                <label><input type="radio" name="${prefix}-mode" value="date" ${mode === 'date' ? 'checked' : ''} ${hasChat ? '' : 'disabled'}>
                    <span><b>按剧情日期送达</b>：故事里到了这一天，信才送到
                    <span class="epi-row epi-indent"><input class="text_pole" id="${prefix}-arrival" value="${esc(arrival)}" placeholder="送达日期，如 1889-06-17">${quick}</span>
                    <small class="epi-muted">路上走多久由你定：同城一两天，跨国一周左右，跨洋两三周。剧情日期会每隔几层自动推算，也可以在「设置」里手动改。</small></span></label>
                <label><input type="radio" name="${prefix}-mode" value="floors" ${mode === 'floors' ? 'checked' : ''} ${hasChat ? '' : 'disabled'}>
                    <span><b>按聊天楼层送达</b>：再聊 <input class="text_pole epi-num" id="${prefix}-floors" type="number" min="1" max="500" value="${esc(floors)}"> 层后送到
                    <small class="epi-muted">故事里没有明确日期时用这个。</small></span></label>
                <label><input type="radio" name="${prefix}-mode" value="instant" ${mode === 'instant' || !hasChat ? 'checked' : ''}>
                    <span><b>立即送达</b>：不等了，现在就送到</span></label>
            </div>${viaBox}`;
    }

    readDelivery(prefix) {
        const q = sel => this.root.querySelector(sel);
        return {
            mode: this.root.querySelector(`input[name="${prefix}-mode"]:checked`)?.value || 'instant',
            arrival: q(`#${prefix}-arrival`)?.value.trim() || '',
            floors: Math.max(1, parseInt(q(`#${prefix}-floors`)?.value, 10) || 8),
            via: q(`#${prefix}-via`)?.value.trim() || '',
            leg: Math.max(0, parseInt(q(`#${prefix}-leg`)?.value, 10) || 0),
            target: normalizeDate(q(`#${prefix}-target`)?.value.trim()) ? q(`#${prefix}-target`).value.trim() : '',
        };
    }

    // 托人转交的时间安排：到转交人手里 → 最晚转交 → 收信人收到
    syncViaPlan(prefix) {
        const el = this.root.querySelector(`[data-role="via-plan"][data-prefix="${prefix}"]`);
        if (!el) return;
        const dv = this.readDelivery(prefix);
        if (!dv.via) { el.textContent = ''; return; }
        if (dv.mode === 'floors') {
            el.textContent = `信先走 ${dv.floors} 层到 ${dv.via} 手里；TA 转交以后再过 ${dv.leg || 1} 层送到。TA 拿着信超过 4 层还没处理，会提醒你。`;
            return;
        }
        const toVia = dv.mode === 'date' ? dv.arrival : (this.hooks.getStoryDate() || '');
        const earliest = toVia ? addDays(toVia, dv.leg) : '';
        if (!dv.target) {
            el.textContent = toVia ? `${toVia} 到 ${dv.via} 手里；TA 当天就转交的话，${earliest} 送到。` : '';
            return;
        }
        const deadline = viaDeadline(dv.target, dv.leg);
        const tight = toVia && normalizeDate(deadline) < normalizeDate(toVia);
        el.innerHTML = tight
            ? `<span class="epi-warn">来不及：${esc(toVia)} 才到 ${esc(dv.via)} 手里，转交后还要走 ${dv.leg} 天，最早 ${esc(earliest)} 才能送到。</span>`
            : `${esc(toVia || '（日期未定）')} 到 ${esc(dv.via)} 手里 → TA <b>最晚 ${esc(deadline)}</b> 要看完、转交出去 → ${esc(dv.target)} 前送到。到了期限 TA 还没处理，会提醒你。`;
    }

    // 转交状态的小标签
    viaChip(l) {
        const dv = l.delivery;
        if (!dv?.via) return '';
        const via = esc(dv.via);
        const map = {
            toVia: `🤝 经 ${via} 转交`,
            atVia: `🤝 在 ${via} 手里`,
            held: `🤝 ${via} 先留着`,
            withheld: `🚫 被 ${via} 扣下`,
        };
        const key = dv.status === 'transit' ? (dv.stage === 'toVia' ? 'toVia' : null) : dv.status;
        const text = map[key] || `🤝 经 ${via} 转交${dv.tampered ? ' · 被拆过' : ''}`;
        return `<span class="epi-chip epi-via">${text}${dv.opened && key && key !== 'toVia' ? ' · 拆看过' : ''}</span>`;
    }

    etaText(l) {
        const dv = l.delivery;
        if (!dv) return '';
        if (dv.mode === 'floors') {
            const left = (dv.sentFloor + dv.floors) - this.hooks.getFloor();
            const to = dv.via && dv.stage === 'toVia' ? `到 ${dv.via} 手里` : '';
            return left > 0 ? `还要 ${left} 层${to}` : '马上就到';
        }
        const to = dv.via && dv.stage === 'toVia' ? `送到 ${dv.via} 手里` : '送达';
        return dv.eta ? `预计 ${dv.eta} ${to}` : '送达日期未定';
    }

    // 把一封信设为“在途”
    startTransit(letter, { mode, arrival, floors, via, leg, target = '' }, extra = {}) {
        if (via) {
            // 托人转交：第一段送到转交人手里
            letter.delivery = {
                mode,
                eta: mode === 'date' ? arrival : '',
                floors: mode === 'floors' ? floors : 0,
                sentFloor: this.hooks.getFloor(),
                chatId: this.hooks.getChatId(),
                status: 'transit',
                via,
                stage: 'toVia',
                leg2: { days: leg ?? 1, floors: Math.max(1, leg || 2) },
                target: mode === 'date' ? target : '',
                viaDeadline: mode === 'date' && target ? viaDeadline(target, leg) : '',
                reader: letter.recipients[0] || '',
                ...extra,
            };
            return;
        }
        letter.events.push(...deliveryEvents(letter, '', letter.events, { sentOnly: true }));
        letter.delivery = {
            mode,
            eta: mode === 'date' ? arrival : '',
            floors: mode === 'floors' ? floors : 0,
            sentFloor: this.hooks.getFloor(),
            chatId: this.hooks.getChatId(),
            status: 'transit',
            reader: letter.recipients[0] || '',
            ...extra,
        };
    }

    // 立即送到转交人手里
    instantToVia(letter, dv, arrival) {
        letter.delivery = {
            mode: 'instant', status: 'atVia', eta: '', via: dv.via, stage: 'atVia', viaArrivedAt: arrival,
            chatId: this.hooks.getChatId(), sentFloor: this.hooks.getFloor(),
            leg2: { days: dv.leg ?? 0, floors: Math.max(1, dv.leg || 2) }, reader: letter.recipients[0] || '',
            target: dv.target || '', viaDeadline: dv.target ? viaDeadline(dv.target, dv.leg) : '',
        };
        letter.events.push(...viaReceivedEvents(letter, dv.via, arrival, letter.events));
    }

    async openSendDialog() {
        const d = this.draft;
        if (!d.body.trim()) { toastr?.info('信还是空的'); return; }
        // 信头还有空着的：先让 AI 补全（每封信只自动补一次）
        const missing = ['recipients', 'writtenAt', 'placeFrom', 'placeTo'].some(k => !parseNames(d[k]).length);
        if ((missing || this.draftTravel == null) && !this.headFilled && this.hooks.hasChat() && this.hooks.getSettings().autoFill !== false) {
            toastr?.info('先让 AI 补全信头……');
            await this.aiFillHead({ auto: true });
            this.headFilled = true;
        }
        const rs = parseNames(d.recipients);
        if (!rs.length) { toastr?.info('先填「收信人」'); return; }
        const s = this.hooks.getSettings();
        const base = d.writtenAt || this.hooks.getStoryDate();
        const reader = rs[0];
        const toMe = this.isMe(reader);
        const charName = this.hooks.getCharName();
        const mismatch = !toMe && charName && !rs.some(r => findPerson(this.archive, r) ? findPerson(this.archive, r) === findPerson(this.archive, charName) : r === charName);

        this.openDialog(`
            <h3>寄出这封信</h3>
            <p>寄给 <b>${esc(rs.join('、'))}</b>${d.writtenAt ? `，写于 ${esc(d.writtenAt)}` : ''}。</p>
            ${this.draftTravel != null ? `<p class="epi-muted">AI 估计从 ${esc(d.placeFrom || '寄出地')} 到 ${esc(d.placeTo || '寄往地')} 路上要走 ${this.draftTravel} 天，下面的送达日期已经按这个算好了，可以改。</p>` : ''}
            ${this.deliveryFields('epi-send', { base, arrival: addDays(base, this.draftTravel ?? 3) || '', floors: s.delivery.floors, mode: s.delivery.mode, via: d.delivery?.via || '' })}
            <div class="epi-send-later">
                <label class="checkbox_label"><input type="checkbox" id="epi-send-auto" ${s.delivery.autoSwitch ? 'checked' : ''}> 信到了就自动切过去看 ${esc(reader)} 的收信反应（不勾的话，会先提醒你）</label>
                <p class="epi-muted">寄出后，你这边的剧情照常继续。${esc(reader)} 在信送到之前不会知道信的内容。</p>
            </div>
            <div class="epi-send-now">
                <p class="epi-muted">立即送达以后：</p>
                <div class="epi-choice">
                    <label><input type="radio" name="epi-send-next" value="chat" ${this.hooks.hasChat() ? 'checked' : 'disabled'}> <span>切到 <b data-role="next-who">${esc(reader)}</b> 那边，看<span data-role="next-what">收信反应</span></span></label>
                    <label data-role="next-reply"><input type="radio" name="epi-send-next" value="reply" ${this.hooks.hasChat() ? '' : 'checked'}> <span>让 <b>${esc(reader)}</b> 直接写回信</span></label>
                    <label><input type="radio" name="epi-send-next" value="archive"> 只记录送达，不做别的</label>
                </div>
            </div>
            ${lookWarnings(d).map(w => `<p class="epi-warn">⚠ ${esc(w)}（可以在「✦ 外观与款式」里换。）</p>`).join('')}
            ${mismatch ? `<p class="epi-warn" data-role="mismatch">当前聊天的角色是 ${esc(charName)}，不是收信人。切过去看收信反应时，会由 ${esc(charName)} 的 AI 来描写 ${esc(reader)} 读信的场景。</p>` : ''}
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="send-confirm">寄出</button>
            </div>`);
        this.syncSendDialog();
    }

    // 立即送达时才显示“送达以后做什么”
    syncSendDialog() {
        const mode = this.root.querySelector('input[name="epi-send-mode"]:checked')?.value;
        const now = this.root.querySelector('.epi-send-now');
        const later = this.root.querySelector('.epi-send-later');
        if (now) now.hidden = mode !== 'instant';
        if (later) later.hidden = mode === 'instant';
        // 托人转交时，立即送达是送到转交人手里
        const via = this.root.querySelector('#epi-send-via')?.value.trim();
        const who = this.root.querySelector('[data-role="next-who"]');
        if (who) {
            who.dataset.reader = who.dataset.reader || who.textContent;
            who.textContent = via || who.dataset.reader;
            this.root.querySelector('[data-role="next-what"]').textContent = via ? '拿到信以后怎么处理' : '收信反应';
            const r = this.root.querySelector('[data-role="next-reply"]');
            if (r) r.hidden = !!via;
            const mm = this.root.querySelector('[data-role="mismatch"]');
            if (mm) mm.hidden = !!via;
        }
    }

    async confirmSend() {
        const dv = this.readDelivery('epi-send');
        if (dv.mode === 'date' && !normalizeDate(dv.arrival)) { toastr?.warning('送达日期要写成 1889-06-17 这样的格式'); return; }
        if (dv.via && parseNames(this.draft.recipients).some(r => r === dv.via || (findPerson(this.archive, r) && findPerson(this.archive, r) === findPerson(this.archive, dv.via)))) { toastr?.warning('转交人不能是收信人自己'); return; }
        const auto = !!this.root.querySelector('#epi-send-auto')?.checked;
        const next = this.root.querySelector('input[name="epi-send-next"]:checked')?.value || 'archive';
        const s = this.hooks.getSettings();
        s.delivery.mode = dv.mode;
        if (dv.mode === 'floors') s.delivery.floors = dv.floors;
        this.hooks.saveSettings();

        this.draft.status = 'sent';
        const letter = this.saveDraft({ silent: true });
        const reader = letter.recipients[0];
        if (dv.mode === 'instant' && dv.via) {
            this.instantToVia(letter, dv, dv.arrival || this.hooks.getStoryDate() || letter.writtenAt);
        } else if (dv.mode === 'instant') {
            const arrival = dv.arrival || letter.writtenAt || this.hooks.getStoryDate();
            letter.events.push(...deliveryEvents(letter, arrival, letter.events));
            letter.delivery = { mode: 'instant', status: 'viewed', eta: arrival, reader };
        } else {
            this.startTransit(letter, dv, { auto });
        }
        this.store.save();
        this.draft = clone(letter);
        this.closeDialog();
        if (s.animations) await playSeal(letter, { flyOut: next !== 'archive' || dv.mode !== 'instant', render: this.renderOpts(letter) });

        if (dv.mode !== 'instant') {
            toastr?.success(`信已寄出，${this.etaText(letter)}`);
            this.renderPostbox();
            this.show('edit');
            return;
        }
        if (dv.via) {
            toastr?.success(`信交到了 ${dv.via} 手里`);
            this.renderPostbox();
            if (next === 'chat' && !this.isMe(dv.via)) {
                this.root.classList.add('epi-hidden');
                await this.hooks.switchToVia(letter);
            } else {
                this.show('edit');
            }
            return;
        }
        toastr?.success('信已送达');
        if (next === 'chat') {
            this.root.classList.add('epi-hidden');
            await this.hooks.switchToRecipient(letter);
        } else if (next === 'reply') {
            this.openReplyDialog(letter.id, reader);
        } else {
            this.show('edit');
        }
    }

    // 这个名字是不是“我”（当前用户人设）
    isMe(name) {
        const me = this.hooks.getUserName();
        if (!me || !name) return false;
        const p = findPerson(this.archive, me);
        return name === me || (!!p && findPerson(this.archive, name) === p);
    }

    // ================= 让对方回信 =================

    openReplyDialog(letterId, replierName) {
        const l = this.archive.letters[letterId];
        if (!l) return;
        const replier = replierName || l.recipients[0];
        const arrival = arrivalOf(this.archive, l, replier);
        const replyDate = addDays(arrival || l.writtenAt || this.hooks.getStoryDate(), arrival ? 2 : 5) || '';
        const person = findPerson(this.archive, replier);
        const styleInfo = !person
            ? `还没有 ${esc(replier)} 的文风档案，AI 会按自己对这个人的了解来写。可以切到「高级」模式，在「人物」页添加。`
            : `已找到 ${esc(person.name)} 的文风档案：${person.historical ? '真实历史人物，' : ''}${person.styleNotes ? '有文风要点，' : ''}${person.styleSamples.length} 段书信样本。`;
        const isChar = this.hooks.isCurrentCharacter(replier);

        this.openDialog(`
            <h3>让 ${esc(replier)} 回信</h3>
            <p class="epi-muted">回复 ${esc(l.author)} ${esc(l.writtenAt)} 的来信${arrival ? `（${esc(replier)} 于 ${esc(arrival)} 收到）` : ''}。</p>
            ${l.recipients.length > 1 ? `<label>谁来回信<select class="text_pole" id="epi-reply-who">${l.recipients.map(r => `<option ${r === replier ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>` : `<input type="hidden" id="epi-reply-who" value="${esc(replier)}">`}
            ${this.expert ? `<label>回信日期<input class="text_pole" id="epi-reply-date" value="${esc(replyDate)}"></label>` : '<input type="hidden" id="epi-reply-date" value="">'}
            <label>篇幅<select class="text_pole" id="epi-reply-length">${options(LENGTH_LABELS, 'natural')}</select></label>
            <p class="epi-muted">${styleInfo}</p>
            <p class="epi-muted">${isChar ? `会带上 ${esc(replier)} 的角色卡设定和最近的剧情一起写。` : '会根据信件往来和文风档案来写。'}</p>
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="reply-confirm" data-id="${esc(l.id)}">开始写</button>
            </div>`);
    }

    async generateReply(letterId, opts) {
        const l = this.archive.letters[letterId];
        const { replier, replyDate, length } = opts;
        const extra = this.hooks.getCharacterContext(replier) || {};
        const { system, prompt } = buildReplyPrompt(this.archive, l, replier, { replyDate, length, ...extra });
        this.lastReply = { letterId, ...opts };
        this.busy = true;
        toastr?.info(`${replier} 正在写回信……`);
        try {
            const raw = await this.hooks.callAI(system, prompt, { kind: 'reply', replier });
            const body = cleanReply(raw);
            if (!body) throw new Error('AI 没有返回内容');
            this.draft = normalizeLetter({
                id: '（回信草稿）',
                status: 'draft',
                author: replier,
                recipients: [l.author],
                writtenAt: replyDate,
                placeFrom: l.placeTo,
                placeTo: l.placeFrom,
                language: l.language,
                appearance: personStyle(this.archive, replier) || findPerson(this.archive, replier)?.hand ? lookFor(this.archive, replier, { ...l.appearance }).appearance : { ...l.appearance },
                inReplyTo: l.id,
                aiDraft: true,
                body,
                ...(this.hooks.scopeFields?.() || {}),
            }, '');
            this.draft.code = this.autoCode = this.autoCodeFor(this.draft); // 接着两人之间那一套：你写的是【电学5】，这封回信就是【电学6】
            this.setAutoFolder(this.draft, l.folder || '');
            resegment(this.draft);
            this.draftIsNew = true;
            this.draftDirty = true;
            this.closeReader();
            this.open('edit');
            this.setDirty();
            toastr?.success('回信草稿写好了，可以先改一改，再点「收下这封回信」');
        } catch (e) {
            console.error(e);
            toastr?.error('写回信失败：' + (e.message || e));
        } finally {
            this.busy = false;
        }
    }

    // 收下 AI 写的回信：选择怎么送到“我”手上
    acceptReply() {
        const d = this.draft;
        if (!this.expert) {
            // 简单模式：没有寄送，直接存进档案
            d.aiDraft = false;
            d.status = 'sent';
            const letter = this.saveDraft({ silent: true });
            toastr?.success(`回信已存进档案。暗号是 ${letter.code}，在聊天里写上它，AI 就会读到这封回信`);
            this.show('edit');
            return;
        }
        const o = this.archive.letters[d.inReplyTo];
        // 回信路上走的天数，沿用来信的天数
        let days = 3;
        if (o) {
            const arr = arrivalOf(this.archive, o, d.author);
            const n = daysBetween(o.writtenAt, arr);
            if (n != null && n >= 0) days = n;
        }
        const s = this.hooks.getSettings();
        const mode = o?.delivery?.mode && o.delivery.mode !== 'instant' ? o.delivery.mode : s.delivery.mode;
        this.openDialog(`
            <h3>收下 ${esc(d.author)} 的回信</h3>
            <p>回信写于 ${esc(d.writtenAt || '（未填）')}，寄给 ${esc(d.recipients.join('、'))}。它要怎么送到？</p>
            ${this.deliveryFields('epi-acc', { base: d.writtenAt, arrival: addDays(d.writtenAt, days) || '', floors: o?.delivery?.floors || s.delivery.floors, mode, via: '' })}
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">再改改</button>
                <button class="menu_button epi-primary" data-act="accept-confirm">寄出回信</button>
            </div>`);
    }

    async confirmAccept() {
        const dv = this.readDelivery('epi-acc');
        if (dv.mode === 'date' && !normalizeDate(dv.arrival)) { toastr?.warning('送达日期要写成 1889-06-17 这样的格式'); return; }
        const d = this.draft;
        d.aiDraft = false;
        d.status = 'sent';
        const letter = this.saveDraft({ silent: true });
        if (dv.mode === 'instant' && dv.via) {
            this.instantToVia(letter, dv, dv.arrival || letter.writtenAt);
        } else if (dv.mode === 'instant') {
            const arrival = dv.arrival || letter.writtenAt;
            letter.events.push(...deliveryEvents(letter, arrival, letter.events));
            letter.delivery = { mode: 'instant', status: 'arrived', eta: arrival, reader: letter.recipients[0] || '' };
        } else {
            this.startTransit(letter, dv);
        }
        this.store.save();
        this.draft = clone(letter);
        this.closeDialog();
        this.maybeAutoAnalyze(letter.id);
        if (dv.mode === 'instant' && dv.via) {
            this.renderPostbox();
            toastr?.success(`回信交到了 ${dv.via} 手里，转不转交看 ${dv.via} 的了`);
        } else if (dv.mode === 'instant') {
            this.renderPostbox();
            toastr?.success('回信送到了，在右下角的信箱里拆开看');
        } else {
            toastr?.success(`回信已寄出，${this.etaText(letter)}`);
            this.renderPostbox();
        }
        this.show('edit');
    }

    // ================= 翻译 =================

    openTranslateDialog() {
        const d = this.draft;
        if (!d?.body.trim()) { toastr?.info('信还是空的'); return; }
        const guess = { fr: 'fr', en: 'en', de: 'de' }[guessLang(d.language)] || 'fr';
        this.openDialog(`
            <h3>🌐 翻译这封信</h3>
            <div class="epi-grid2">
                <label>翻译成<select class="text_pole" id="epi-tr-target">${options(TRANSLATE_TARGETS, scriptLang(d.language) === 'lat' ? 'zh' : guess)}<option value="__custom">其他语言…</option></select></label>
                <label>文风<select class="text_pole" id="epi-tr-style">${options(TRANSLATE_STYLES, 'period')}</select></label>
            </div>
            <label id="epi-tr-custom-wrap" hidden>语言名称<input class="text_pole" id="epi-tr-custom" placeholder="如 葡萄牙语、拉丁文、古英语"></label>
            <p class="epi-muted">“按写信年代的书信体”会参考写信日期（${esc(d.writtenAt || '未填')}），用那个年代的称呼、客套语和结尾。段落会保持一一对应。</p>
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="translate-run">开始翻译</button>
            </div>
            <div id="epi-tr-result"></div>`, 'epi-dialog-wide');
    }

    async runTranslate() {
        const d = this.draft;
        this.commitRaw(d);
        const sel = this.root.querySelector('#epi-tr-target').value;
        const target = sel === '__custom' ? this.root.querySelector('#epi-tr-custom').value.trim() : TRANSLATE_TARGETS[sel];
        if (!target) { toastr?.info('先填要翻译成什么语言'); return; }
        const style = this.root.querySelector('#epi-tr-style').value;
        const box = this.root.querySelector('#epi-tr-result');
        const btn = this.root.querySelector('[data-act="translate-run"]');
        btn.disabled = true; btn.textContent = '翻译中……';
        try {
            const { system, prompt } = buildTranslatePrompt(d, target, style);
            const out = cleanReply(await this.hooks.callAI(system, prompt, { kind: 'translate', target }));
            if (!out) throw new Error('AI 没有返回内容');
            this.lastTranslation = { target, sel, text: out };
            box.innerHTML = `
                <h4>译文（可以直接改）</h4>
                <textarea class="text_pole epi-tr-text" id="epi-tr-text" rows="12">${esc(out)}</textarea>
                <div class="epi-dialog-actions">
                    <button class="menu_button" data-act="translate-copy">复制</button>
                    <button class="menu_button" data-act="translate-new" title="原信保留，另存一封“译本”">另存为译本</button>
                    <button class="menu_button epi-primary" data-act="translate-replace" title="原文挪到这封信的备注里">替换正文</button>
                </div>`;
        } catch (e) {
            console.error(e);
            box.innerHTML = `<p class="epi-warn">翻译失败：${esc(e.message || e)}</p>`;
        } finally {
            btn.disabled = false; btn.textContent = '重新翻译';
        }
    }

    translationLanguage(target) {
        // 中文译成外语后，纸上就是外语了
        return target === '中文' ? '' : target;
    }

    applyTranslation(asNew) {
        const d = this.draft;
        const text = this.root.querySelector('#epi-tr-text')?.value.trim();
        if (!text || !this.lastTranslation) return;
        const lang = this.translationLanguage(this.lastTranslation.target);
        if (asNew) {
            // 原稿先存下来，不然新写的草稿会丢
            if (this.draftIsNew || this.draftDirty) this.saveDraft({ silent: true });
            const orig = this.draft;
            const copy = normalizeLetter({ ...clone(orig), id: undefined, body: text, language: lang, authenticity: 'translation', status: 'draft', delivery: null, events: [], segments: [], notes: `译自 ${orig.id}` }, '');
            copy.links = { ...(copy.links || {}), translationOf: orig.id };
            const created = createLetter(this.archive, copy);
            this.store.save();
            this.closeDialog();
            this.startEdit(created.id);
            toastr?.success('已另存为译本');
            return;
        }
        d.notes = [d.notes, `【翻译前的原文】\n${d.body}`].filter(Boolean).join('\n\n');
        d.body = text;
        d.language = lang;
        this.presetLang = '';
        this.closeDialog();
        this.commitRaw(d);
        resegment(d);
        this.rerenderKeepScroll();
        this.setDirty();
        toastr?.success('已替换正文，原文放在这封信的备注里');
    }

    // 阅读页：看中文译文（会缓存，下次直接显示）
    async showReaderTranslation(id) {
        const l = this.archive.letters[id];
        const box = this.root.querySelector('.epi-reader-translation');
        if (!l || !box) return;
        if (l.translations?.zh?.source === l.body) {
            box.hidden = !box.hidden;
            return;
        }
        box.hidden = false;
        box.innerHTML = '<p class="epi-muted">翻译中……</p>';
        try {
            const { system, prompt } = buildTranslatePrompt(l, '中文', 'keep');
            const out = cleanReply(await this.hooks.callAI(system, prompt, { kind: 'translate', target: '中文' }));
            if (!out) throw new Error('AI 没有返回内容');
            l.translations = { ...(l.translations || {}), zh: { text: out, source: l.body } };
            this.store.save();
            box.innerHTML = `<h4>中文译文</h4><div class="epi-tr-read">${esc(out)}</div>`;
        } catch (e) {
            box.innerHTML = `<p class="epi-warn">翻译失败：${esc(e.message || e)}</p>`;
        }
    }

    // ================= 从聊天记录导入 =================

    openImportDialog() {
        const n = this.hooks.getChat().length;
        if (!n) { toastr?.info('当前没有打开聊天，或者聊天是空的'); return; }
        this.openDialog(`
            <h3>📥 从聊天记录里找信</h3>
            <p class="epi-muted">在当前聊天（共 ${n} 条消息）里找出已经写出来的信，逐字存进档案。</p>
            <div class="epi-grid2">
                <label>范围<select class="text_pole" id="epi-imp-range">
                    ${[10, 30, 50, 100, 200].filter(k => k < n).map(k => `<option value="${n - k}" data-k="${k}" ${k === (this.impRange || 50) ? 'selected' : ''}>最近 ${k} 条</option>`).join('')}
                    <option value="0" data-k="all" ${this.impRange === 'all' || n <= 10 ? 'selected' : ''}>整个聊天</option>
                    <option value="custom" data-k="custom" ${this.impRange === 'custom' ? 'selected' : ''}>自定义楼层…</option>
                </select></label>
                <label>方法<select class="text_pole" id="epi-imp-method">
                    <option value="format">按格式识别：快，不调用 AI</option>
                    <option value="ai">AI 识别：更准，会调用 AI</option>
                    ${this.expert ? '<option value="shell">找空壳信：剧情里提到了、正文还没写的信（AI）</option>' : ''}
                </select></label>
            </div>
            <div class="epi-imp-custom" ${this.impRange === 'custom' ? '' : 'hidden'}>
                <span class="epi-row">第 <input type="number" class="text_pole epi-num" id="epi-imp-from" min="0" max="${n - 1}" value="${esc(this.impOpts?.from ?? Math.max(0, n - 30))}"> 条 到 第 <input type="number" class="text_pole epi-num" id="epi-imp-to" min="0" max="${n - 1}" value="${esc(this.impOpts?.to ?? n - 1)}"> 条（楼层号就是消息右上角的 #数字）</span>
            </div>
            <div class="epi-imp-batch">
                <b>分批</b>
                <div class="epi-grid2">
                    <label>每批最多多少字<select class="text_pole" id="epi-imp-chars">
                        ${[[10000, '1 万字'], [20000, '2 万字'], [30000, '3 万字（默认）'], [50000, '5 万字'], [80000, '8 万字'], [120000, '12 万字']].map(([v, t]) => `<option value="${v}" ${(this.impOpts?.maxChars || 30000) === v ? 'selected' : ''}>${t}</option>`).join('')}
                    </select></label>
                    <label>每批最多几条消息（0 = 不限）<input type="number" class="text_pole" id="epi-imp-msgs" min="0" max="500" value="${esc(this.impOpts?.maxMsgs ?? 0)}"></label>
                </div>
                <label class="checkbox_label"><input type="checkbox" id="epi-imp-likely" ${this.impOpts?.onlyLikely === false ? '' : 'checked'}> 只发可能有信的消息（有称呼、落款，或者提到“信”的）——明显没有信的不发，省调用</label>
                <p class="epi-muted">一批越大，调用次数越少，但要求模型能读那么长：大多数模型 3 万到 5 万字没问题；用 DeepSeek、Gemini、Claude 这类长上下文模型可以开到 8 万、12 万字。一批太长，有的模型会漏看。</p>
            </div>
            <p class="epi-muted" id="epi-imp-est"></p>
            <p class="epi-muted" ${this.expert ? '' : 'hidden'}>空壳信：比如“他写了五封信交给提奥保管”，信已经存在，但正文没出现在聊天里。会建好这几封信、记下在谁手里、哪天该送到，正文之后再写。</p>
            <p class="epi-muted">按格式识别：找“称呼……结尾/署名”这样的段落。AI 识别：AI 只负责指出每封信从哪句开始、到哪句结束，正文一律从聊天原文逐字截取，AI 改写过的内容不会进档案。</p>
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="import-run">开始查找</button>
            </div>
            <div id="epi-imp-result"></div>`, 'epi-dialog-wide');
        this.updateImportEstimate();
    }

    // 范围和分批设置
    importOpts() {
        const q = sel => this.root.querySelector(sel);
        const n = this.hooks.getChat().length;
        const rangeSel = q('#epi-imp-range');
        const custom = rangeSel?.value === 'custom';
        let from = custom ? parseInt(q('#epi-imp-from').value, 10) : parseInt(rangeSel?.value, 10);
        let to = custom ? parseInt(q('#epi-imp-to').value, 10) : n - 1;
        if (!Number.isFinite(from)) from = 0;
        if (!Number.isFinite(to)) to = n - 1;
        if (from > to) [from, to] = [to, from];
        const o = {
            from: Math.max(0, from),
            to: Math.min(n - 1, to),
            maxChars: parseInt(q('#epi-imp-chars')?.value, 10) || 30000,
            maxMsgs: Math.max(0, parseInt(q('#epi-imp-msgs')?.value, 10) || 0),
            onlyLikely: !!q('#epi-imp-likely')?.checked,
        };
        this.impOpts = { ...(this.impOpts || {}), ...o, ...(custom ? {} : { from: undefined, to: undefined }) };
        return o;
    }

    // AI 识别时，聊天记录太长会分几批发给 AI：提前告诉用户要调用几次
    updateImportEstimate() {
        const el = this.root.querySelector('#epi-imp-est');
        const rangeSel = this.root.querySelector('#epi-imp-range');
        if (!el || !rangeSel) return;
        const k = rangeSel.selectedOptions[0]?.dataset.k;
        this.impRange = k === 'all' ? 'all' : k === 'custom' ? 'custom' : parseInt(k, 10) || 50;
        this.root.querySelector('.epi-imp-custom').hidden = k !== 'custom';
        const method = this.root.querySelector('#epi-imp-method').value;
        this.root.querySelector('.epi-imp-batch').hidden = method === 'format';
        const o = this.importOpts();
        const chat = this.hooks.getChat();
        const inRange = chat.slice(o.from, o.to + 1).filter(m => m && !m.is_system && typeof m.mes === 'string' && !m.extra?.epistolary);
        const chars = inRange.reduce((x, m) => x + m.mes.length, 0);
        const fmt = c => (c >= 10000 ? `${(c / 10000).toFixed(1)} 万` : `${c} `);
        const head = `第 ${o.from}–${o.to} 条，共 ${inRange.length} 条消息、约 ${fmt(chars)}字（平均每条 ${fmt(Math.round(chars / Math.max(1, inRange.length)))}字）。`;
        if (method === 'format') { el.textContent = `${head}按格式识别不调用 AI。`; return; }
        const chunks = chunkChat(chat, o);
        const sent = chunks.reduce((x, c) => x + c.length, 0);
        const skipped = inRange.length - sent;
        el.textContent = `${head}${o.onlyLikely && skipped ? `筛掉明显没有信的 ${skipped} 条，` : ''}${chunks.length ? `分 ${chunks.length} 批，调用 ${chunks.length} 次 AI。` : '没有要发给 AI 的消息。'}`;
    }

    async runImport() {
        const chat = this.hooks.getChat();
        const opts = this.importOpts();
        const from = opts.from;
        const method = this.root.querySelector('#epi-imp-method').value;
        const box = this.root.querySelector('#epi-imp-result');
        const btn = this.root.querySelector('[data-act="import-run"]');
        btn.disabled = true;
        this.importMode = method;
        if (method === 'shell') { await this.runShellImport(chat, opts, box, btn); return; }
        let found = [];
        try {
            if (method === 'ai') {
                const chunks = chunkChat(chat, opts);
                for (let i = 0; i < chunks.length; i++) {
                    btn.textContent = `AI 识别中 ${i + 1}/${chunks.length}……`;
                    const { system, prompt } = buildImportPrompt(chunks[i]);
                    const out = await this.hooks.callAI(system, prompt, { kind: 'import' });
                    for (const r of parseImportResponse(out)) {
                        const m = chat[Number(r.message)];
                        if (!m) continue;
                        const sliced = sliceVerbatim(m.mes, r.start, r.end);
                        const text = sliced && dropParagraphs(sliced, r.skip);
                        if (!text) continue;
                        found.push({ mesIndex: Number(r.message), speaker: m.name, text, author: r.author || m.name || '', recipient: r.recipient || '', date: normalizeDate(r.date) ? r.date : '', place: r.place || '', kind: r.kind === 'note' ? 'note' : 'letter' });
                    }
                }
            } else {
                found = detectInChat(chat, { from }).filter(f => f.mesIndex <= opts.to);
            }
        } catch (e) {
            console.error(e);
            box.innerHTML = `<p class="epi-warn">查找失败：${esc(e.message || e)}</p>`;
            btn.disabled = false; btn.textContent = '重新查找';
            return;
        }
        btn.disabled = false; btn.textContent = '重新查找';
        // 同一段文字只留一份
        const seen = new Set();
        found = found.filter(f => { const k = f.text.replace(/\s/g, ''); if (seen.has(k)) return false; seen.add(k); return true; });
        this.importFound = found.map(f => ({ ...f, dup: findDuplicate(this.archive, f.text) }));
        if (!found.length) {
            box.innerHTML = `<p class="epi-muted">没有找到。${method === 'format' ? '格式比较随意的信，可以换成「AI 识别」再试。' : ''}</p>`;
            return;
        }
        const storyDate = this.hooks.getStoryDate();
        box.innerHTML = `
            <h4>找到 ${found.length} 封</h4>
            ${this.importFound.map((f, i) => `
                <div class="epi-imp-item">
                    <label class="checkbox_label"><input type="checkbox" data-imp="${i}" ${f.dup ? '' : 'checked'}> 第 ${f.mesIndex} 条消息（${esc(f.speaker || '')}）${f.dup ? `<span class="epi-chip">档案里已有：${esc(f.dup)}</span>` : ''}</label>
                    <div class="epi-grid3">
                        <label>写信人<input class="text_pole" data-imp-f="author" data-i="${i}" value="${esc(f.author)}"></label>
                        <label>收信人<input class="text_pole" data-imp-f="recipient" data-i="${i}" value="${esc(f.recipient)}"></label>
                        <label>日期<input class="text_pole" data-imp-f="date" data-i="${i}" value="${esc(f.date || (this.expert ? storyDate : ''))}"></label>
                        <label>是<select class="text_pole" data-imp-f="kind" data-i="${i}"><option value="letter" ${f.kind !== 'note' ? 'selected' : ''}>✉ 信</option><option value="note" ${f.kind === 'note' ? 'selected' : ''}>🗒 便条 / 纸条</option></select></label>
                    </div>
                    <details><summary class="epi-muted">${esc(preview(f.text, 80))}</summary><pre class="epi-pre">${esc(f.text)}</pre></details>
                </div>`).join('')}
            <label class="checkbox_label"><input type="checkbox" id="epi-imp-read" checked> 记为收信人已经读过（他们会“记得”信里的内容）</label>
            <div class="epi-dialog-actions">
                <button class="menu_button epi-primary" data-act="import-confirm">导入勾选的信</button>
            </div>`;
    }

    // 空壳信：AI 只找“提到了的信”，不写内容
    async runShellImport(chat, opts, box, btn) {
        let found = [];
        try {
            const chunks = chunkChat(chat, opts);
            for (let i = 0; i < chunks.length; i++) {
                btn.textContent = `AI 查找中 ${i + 1}/${chunks.length}……`;
                const { system, prompt } = buildShellPrompt(chunks[i], { userName: this.hooks.getUserName(), storyDate: this.hooks.getStoryDate() });
                found.push(...parseShellResponse(await this.hooks.callAI(system, prompt, { kind: 'shell' })));
            }
        } catch (e) {
            console.error(e);
            box.innerHTML = `<p class="epi-warn">查找失败：${esc(e.message || e)}</p>`;
            btn.disabled = false; btn.textContent = '重新查找';
            return;
        }
        btn.disabled = false; btn.textContent = '重新查找';
        this.shellFound = found.map(f => ({ ...f, dup: findShellDuplicate(this.archive, f) }));
        if (!found.length) { box.innerHTML = '<p class="epi-muted">没有找到提到了、但正文没写的信。</p>'; return; }
        const storyDate = this.hooks.getStoryDate();
        const stateSel = (i, v) => `<select class="text_pole" data-imp-f="state" data-i="${i}">${options(SHELL_STATES, v)}</select>`;
        box.innerHTML = `
            <h4>找到 ${found.length} 封空壳信</h4>
            ${this.shellFound.map((f, i) => `
                <div class="epi-imp-item">
                    <label class="checkbox_label"><input type="checkbox" data-imp="${i}" ${f.dup ? '' : 'checked'}> 第 ${f.message} 条消息提到${f.label ? `：信封上写着「${esc(f.label)}」` : ''}${f.dup ? `<span class="epi-chip">档案里已有：${esc(f.dup)}</span>` : ''}</label>
                    ${f.note ? `<div class="epi-muted">${esc(f.note)}</div>` : ''}
                    <div class="epi-grid3">
                        <label>写信人<input class="text_pole" data-imp-f="author" data-i="${i}" value="${esc(f.author)}"></label>
                        <label>收信人<input class="text_pole" data-imp-f="recipient" data-i="${i}" value="${esc(f.recipients.join('、'))}"></label>
                        <label>写信日期<input class="text_pole" data-imp-f="date" data-i="${i}" value="${esc(f.writtenAt || storyDate)}"></label>
                        <label>信封上的字<input class="text_pole" data-imp-f="label" data-i="${i}" value="${esc(f.label)}"></label>
                        <label>现在<span>${stateSel(i, f.state)}</span></label>
                        <label>在谁手里（转交 / 保管人）<input class="text_pole" data-imp-f="holder" data-i="${i}" value="${esc(f.holder)}"></label>
                        <label>该哪天送到<input class="text_pole" data-imp-f="target" data-i="${i}" value="${esc(f.target)}" placeholder="不知道就留空"></label>
                        <label>从保管人那里寄出后路上几天<input class="text_pole epi-num" type="number" min="0" data-imp-f="leg" data-i="${i}" value="${esc(f.legDays)}"></label>
                        <label>已经读过的人<input class="text_pole" data-imp-f="readers" data-i="${i}" value="${esc(f.readers.join('、'))}"></label>
                    </div>
                </div>`).join('')}
            <p class="epi-muted">建好以后，信件列表里会标着「📄 空壳 · 待写正文」。正文可以之后再写；在那之前，谁拆开这封信，AI 只会写到拆开为止，不会自己编内容。</p>
            <div class="epi-dialog-actions">
                <button class="menu_button epi-primary" data-act="import-confirm">建立勾选的空壳信</button>
            </div>`;
    }

    confirmShellImport() {
        const items = [...this.root.querySelectorAll('[data-imp]')].filter(c => c.checked).map(c => parseInt(c.dataset.imp, 10));
        if (!items.length) { toastr?.info('没有勾选'); return; }
        const val = (i, f) => this.root.querySelector(`[data-imp-f="${f}"][data-i="${i}"]`)?.value.trim() || '';
        const today = this.hooks.getStoryDate();
        const created = [];
        for (const i of items) {
            const f = this.shellFound[i];
            const author = val(i, 'author');
            const date = val(i, 'date');
            const state = val(i, 'state') || 'sealed';
            const holder = val(i, 'holder');
            const target = normalizeDate(val(i, 'target')) ? val(i, 'target') : '';
            const leg = Math.max(0, parseInt(val(i, 'leg'), 10) || 0);
            const letter = createLetter(this.archive, {
                ...(this.hooks.scopeFields?.() || {}),
                author,
                recipients: parseNames(val(i, 'recipient')),
                writtenAt: date,
                title: val(i, 'label'),
                body: '',
                shell: true,
                status: state === 'sealed' ? 'sealed' : 'sent',
                appearance: { ...lookFor(this.archive, author).appearance, ...(f.wax ? { wax: f.wax } : {}) },
                source: { chatId: this.hooks.getChatId(), mes: f.message },
            });
            const reader = letter.recipients[0] || '';
            const when = today || date;
            const base = { chatId: this.hooks.getChatId(), sentFloor: this.hooks.getFloor(), reader };
            if (state === 'withVia' && holder) {
                letter.events = viaReceivedEvents(letter, holder, when, []);
                letter.delivery = {
                    ...base, mode: 'instant', status: 'held', stage: 'atVia', via: holder, eta: '',
                    viaArrivedAt: when, viaArrivedFloor: this.hooks.getFloor(),
                    leg2: { days: leg, floors: Math.max(1, leg || 2) },
                    target, viaDeadline: target ? viaDeadline(target, leg) : '',
                };
            } else if (state === 'transit') {
                letter.events = deliveryEvents(letter, '', [], { sentOnly: true });
                letter.delivery = { ...base, mode: target ? 'date' : 'floors', eta: target, floors: target ? 0 : 8, status: 'transit' };
            } else if (state === 'delivered') {
                letter.events = deliveryEvents(letter, '', [], { sentOnly: true });
                for (const r of letter.recipients) letter.events.push({ id: nextEventId(letter.events), type: 'received', who: r, date: when, segments: null, to: '', note: '' });
                letter.delivery = { ...base, mode: 'instant', status: 'arrived', eta: when, arrivedAt: when };
            } else if (state === 'read') {
                letter.events = deliveryEvents(letter, when, []);
                letter.delivery = { ...base, mode: 'instant', status: 'viewed', eta: when, arrivedAt: when };
            } else {
                letter.events = [];
                letter.delivery = null;
            }
            for (const r of parseNames(val(i, 'readers'))) {
                if (!letter.events.some(e => e.type === 'read' && e.who === r)) letter.events.push({ id: nextEventId(letter.events), type: 'read', who: r, date: when, segments: null, to: '', note: '' });
                if (letter.delivery && r === letter.delivery.via) letter.delivery.opened = true;
            }
            created.push(letter.id);
        }
        this.store.save();
        this.closeDialog();
        this.renderPostbox();
        toastr?.success(`已建立 ${created.length} 封空壳信，正文可以之后再写`);
        this.show('list');
    }

    confirmImport() {
        if (this.importMode === 'shell') { this.confirmShellImport(); return; }
        const read = this.root.querySelector('#epi-imp-read')?.checked;
        const items = [...this.root.querySelectorAll('[data-imp]')].filter(c => c.checked).map(c => parseInt(c.dataset.imp, 10));
        if (!items.length) { toastr?.info('没有勾选'); return; }
        const val = (i, f) => this.root.querySelector(`[data-imp-f="${f}"][data-i="${i}"]`)?.value.trim() || '';
        const created = [];
        for (const i of items) {
            const f = this.importFound[i];
            const date = val(i, 'date');
            const kind = val(i, 'kind') === 'note' ? 'note' : 'letter';
            const look = lookFor(this.archive, val(i, 'author')).appearance;
            if (kind === 'note' && f.note) Object.assign(look, { noteStyle: f.note.style || 'scrap', ...(f.note.style === 'custom' ? { noteDesc: f.note.desc || '', noteWord: f.note.word || '' } : {}) });
            const letter = createLetter(this.archive, {
                ...(this.hooks.scopeFields?.() || {}),
                kind,
                author: val(i, 'author'),
                recipients: parseNames(val(i, 'recipient')),
                writtenAt: date,
                placeFrom: f.place || '',
                body: f.text,
                status: 'sent',
                appearance: look,
                enclosures: extractEnclosures(f.text),
                source: { chatId: this.hooks.getChatId(), mes: f.mesIndex },
            });
            letter.events = read ? deliveryEvents(letter, date, []) : deliveryEvents(letter, '', [], { sentOnly: true });
            letter.delivery = { mode: 'instant', status: 'viewed', eta: date, reader: letter.recipients[0] || '' };
            created.push(letter.id);
        }
        this.store.save();
        this.closeDialog();
        toastr?.success(`已导入 ${created.length} 封信`);
        // 简单模式下，自动补关键词（一封一封来，免得同时发太多请求）
        (async () => { for (const id of created) { this.maybeAutoAnalyze(id); await new Promise(r => setTimeout(r, 1500)); } })();
        this.show('list');
    }

    // ================= 款式包 =================

    styleCard(pack, key, deletable) {
        const fake = { appearance: { ...this.draft.appearance, ...pack.appearance }, language: pack.language || this.draft.language };
        const sample = scriptLang(fake.language) === 'lat' ? 'Mon cher ami,' : '见字如晤，近来可好？';
        return `<button class="epi-style-card" data-act="style-apply" data-key="${esc(key)}" title="${esc(pack.desc || '')}">
            <div class="${esc(paperClasses(fake))} epi-style-swatch">${paperLayer(fake, hashSeed(key))}<span class="epi-paper-body">${esc(sample)}</span></div>
            <span class="epi-style-name">${esc(pack.name)}</span>
            ${pack.desc ? `<span class="epi-style-desc">${esc(pack.desc)}</span>` : ''}
            ${boundPeople(this.archive, pack.id).length ? `<span class="epi-style-bound" title="这些人写的新信默认用这套">📌 ${esc(boundPeople(this.archive, pack.id).join('、'))}</span>` : ''}
            ${deletable ? `<span class="epi-style-del" data-act="style-del" data-key="${esc(key)}" title="删除">✕</span>` : ''}
        </button>`;
    }

    lookSummary(a) {
        const hand = HANDS[a.font]?.label || '';
        const m = a.mode || {};
        const v = (key, normal) => (m[key] === 'follow' ? '' : m[key] === 'custom' ? (a.custom?.[key] ? `“${String(a.custom[key]).slice(0, 10)}”` : '自定义') : normal);
        const follow = Object.keys(m).filter(k => m[k] === 'follow').length;
        const note = isNote(this.draft) ? `🗒 ${a.noteStyle === 'custom' ? (a.noteDesc || '自定义') : (NOTE_STYLES[a.noteStyle] || NOTE_STYLES.scrap).label}` : '';
        return [note || v('orientation', ORIENTATIONS[a.orientation]?.replace(/（.*）/, '')), v('paper', PAPERS[a.paper]), v('ink', a.ink === 'custom' ? '自定义墨色' : INKS[a.ink]?.label), v('font', hand && `字迹${hand}`), v('size', a.size && a.size !== 'md' ? `字号${SIZE_LABELS[a.size].replace(/（.*）/, '')}` : ''), note ? '' : v('envelope', ENVELOPE_LABELS[a.envelope]), note ? '' : v('wax', WAX_LABELS[a.wax])]
            .filter(Boolean).join(' · ') + (follow ? `  · ${follow} 项跟随文中` : '') + (lookWarnings({ appearance: a }).length ? '  ⚠ 有容易被误读的选项' : '');
    }

    // 你存下的纸条样子：[{ id, desc, word, base }]
    myNoteStyles() { return Array.isArray(this.hooks.getSettings().myNoteStyles) ? this.hooks.getSettings().myNoteStyles : []; }

    // 纸条样子的下拉选项：内置的、你存的、自定义
    noteStyleOptions(d) {
        const a = d.appearance || {};
        const mine = this.myNoteStyles();
        const cur = a.noteStyle === 'custom' ? mine.find(m => m.desc === a.noteDesc && m.word === a.noteWord && m.base === a.noteBase) : null;
        const builtIn = Object.entries(NOTE_STYLES).filter(([k]) => k !== 'custom')
            .map(([k, v]) => `<option value="${k}" ${k === a.noteStyle ? 'selected' : ''}>${esc(v.label)}：${esc(v.desc)}</option>`).join('');
        const saved = mine.length ? `<optgroup label="我的样子">${mine.map(m => `<option value="my:${esc(m.id)}" ${cur?.id === m.id ? 'selected' : ''}>★ ${esc(m.word || '纸条')}：${esc(m.desc || '')}</option>`).join('')}</optgroup>` : '';
        return `${builtIn}${saved}<option value="custom" ${a.noteStyle === 'custom' && !cur ? 'selected' : ''}>自定义…（自己写写在什么上）</option>`;
    }

    // 自定义纸条：写在什么上 + 剧情里叫它什么 + 看起来像哪种纸；可以存成“我的样子”
    noteCustomHtml(d, cls) {
        const a = d.appearance || {};
        const mine = this.myNoteStyles();
        const saved = mine.some(m => m.desc === a.noteDesc && m.word === a.noteWord && m.base === a.noteBase);
        return `<span class="epi-note-custom">
            <span class="epi-lh-label">什么样子</span>
            <input class="${cls} epi-note-desc" data-f="appearance.noteDesc" value="${esc(a.noteDesc || '')}" maxlength="120" list="epi-note-desc-list" placeholder="写在什么上：比如 莫奈的名片背面、一张电车票、餐巾纸">
            <span class="epi-lh-label">剧情里叫它</span>
            <input class="${cls} epi-note-word" data-f="appearance.noteWord" value="${esc(a.noteWord || '')}" maxlength="8" placeholder="叫它：名片">
            <datalist id="epi-note-desc-list">${['写在莫奈的名片背面', '写在一张用过的电车票上', '写在咖啡馆的餐巾纸上', '写在乐谱的空白处', '写在旧报纸的边上', '写在照片背面', '写在一页撕下来的日记上', '写在药方的背面'].map(x => `<option value="${esc(x)}">`).join('')}</datalist>
            <span class="epi-lh-label">看起来像</span>
            <select class="${cls} epi-note-base" data-f="appearance.noteBase">${Object.entries(NOTE_STYLES).filter(([k]) => k !== 'custom').map(([k, v]) => `<option value="${k}" ${k === a.noteBase ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
            <button class="menu_button epi-mini" data-act="note-style-save" ${saved ? 'disabled' : ''} title="存下来，以后在样子的下拉框里直接选">${saved ? '★ 已存' : '☆ 存为我的样子'}</button>
            ${mine.length ? `<span class="epi-note-mine">我的样子：${mine.map(m => `<span class="epi-chip">${esc(m.word || '纸条')}<a href="#" data-act="note-style-del" data-id="${esc(m.id)}" title="删掉这个样子（已经写好的纸条不受影响）">✕</a></span>`).join(' ')}</span>` : ''}
        </span>`;
    }

    // 款式绑定给人：这个人写的新信默认用这一套
    styleBindHtml() {
        const d = this.draft;
        const all = [...STYLE_PACKS, ...(this.archive.styles || [])];
        const opts = cur => `<option value="">不绑定</option>${all.map(p => `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}${STYLE_PACKS.includes(p) ? '' : '（我的）'}</option>`).join('')}`;
        const bound = (this.archive.people || []).filter(p => p.style && findStyle(this.archive, p.style));
        const author = String(d.author || '').trim();
        const me = author ? findPerson(this.archive, author) : null;
        return `<div class="epi-style-bind">
            <h4>📌 绑定给人</h4>
            <p class="epi-muted">绑好以后，以这个人的身份写新信、或者 AI 替 TA 回信，都自动用这套款式（之后还能改）。想绑“现在这个样子”，先点下面的「把当前样子存为我的款式」。</p>
            ${author ? `<div class="epi-row epi-bind-row"><span><b>${esc(author)}</b> 写的信默认用</span><select class="text_pole" data-act="style-bind" data-name="${esc(author)}">${opts(me?.style || '')}</select></div>` : '<p class="epi-muted">先在信头填上写信人，就能给 TA 绑款式。</p>'}
            ${bound.filter(p => !me || p !== me).length ? `<div class="epi-bind-list">${bound.filter(p => !me || p !== me).map(p => `<span class="epi-chip">📌 ${esc(p.name)} → ${esc(findStyle(this.archive, p.style).name)} <a href="#" data-act="style-unbind" data-name="${esc(p.name)}" title="解除绑定">✕</a></span>`).join(' ')}</div>` : ''}
        </div>`;
    }

    // 绑定 / 解除：没有这个人的档案就建一个
    bindStyle(name, id) {
        name = String(name || '').trim();
        if (!name) return null;
        let p = findPerson(this.archive, name);
        if (!p) {
            if (!id) return null;
            p = normalizePerson({ name });
            this.archive.people.push(p);
        }
        p.style = id || '';
        this.store.save();
        return p;
    }

    openStyleDialog() {
        const d = this.draft;
        if (!d) return;
        const mine = this.archive.styles || [];
        const a = d.appearance;
        const row = (label, control, hint) => `
            <div class="epi-ap-row">
                <span class="epi-ap-label">${label}</span>
                <div class="epi-ap-control">${control}${hint ? `<small class="epi-muted">${hint}</small>` : ''}</div>
            </div>`;
        // 每一项都多两个选择：空着（跟随文中）、自定义
        const COLORABLE = { paper: '纸的颜色', envelope: '信封颜色', wax: '火漆颜色', ink: '墨水颜色' };
        const sel = (key, map, value, extra = '') => {
            const m = (a.mode || {})[key] || '';
            return `<select class="text_pole" data-f="appearance.${key}" ${extra}>
                <option value="__follow" ${m === 'follow' ? 'selected' : ''}>空（跟随文中）</option>
                ${options(map, m ? '\u0000' : String(value))}
                <option value="__custom" ${m === 'custom' ? 'selected' : ''}>自定义…</option>
            </select>${m === 'custom' ? `<div class="epi-ap-custom">
                <input class="text_pole" data-f="appearance.custom.${key}" value="${esc((a.custom || {})[key] || '')}" placeholder="自己写：${{ paper: '比如：淡紫色压花信纸，边上有烫金', envelope: '比如：深红色厚卡纸信封', wax: '比如：墨绿火漆，压着橡树叶纹章', ink: '比如：紫罗兰色墨水', font: '比如：字很小、往右斜', size: '比如：越写越小，挤在纸边', wear: '比如：被雨淋过，字有点晕开', orientation: '比如：折成三折' }[key] || '怎么样'}">
                ${COLORABLE[key] ? `<label class="epi-ap-color">${COLORABLE[key]}<input type="color" data-f="appearance.customColor.${key}" value="${esc((a.customColor || {})[key] || '#c8b89a')}"></label>` : ''}
            </div>` : m === 'follow' ? '<div class="epi-muted epi-ap-follow">这一项不告诉 AI，由剧情里怎么写就是怎么样；书信簿里按默认样子显示。</div>' : ''}`;
        };
        // 当前选项的含义（⚠ = 收信人可能会误读）
        const year = parseInt(String(d.writtenAt || '').slice(0, 4), 10) || 0;
        const mean = (field, base = '') => {
            const m = (a.mode || {})[field] ? null : meaningOf(field, a[field], year);
            const txt = m ? `<span class="${m.warn ? 'epi-meaning epi-meaning-warn' : 'epi-meaning'}">${m.warn ? '⚠ ' : '含义：'}${esc(m.text)}</span>` : '';
            return [base, txt].filter(Boolean).join('<br>');
        };
        this.openDialog(`
            <h3>✦ 外观与款式</h3>
            <h4>一键套用</h4>
            <p class="epi-muted">点一下套用整套外观。只改样子，不动正文。</p>
            <div class="epi-style-grid">${STYLE_PACKS.map(p => this.styleCard(p, p.id, false)).join('')}</div>
            ${mine.length ? `<h4>我的款式</h4><div class="epi-style-grid">${mine.map((p, i) => this.styleCard(p, `mine:${i}`, true)).join('')}</div>` : ''}
            ${this.styleBindHtml()}

            <h4>信纸</h4>
            ${isNote(d) ? row('纸条', `<select class="text_pole" data-f="appearance.noteStyle">${this.noteStyleOptions(d)}</select>${a.noteStyle === 'custom' ? this.noteCustomHtml(d, 'text_pole') : ''}`, '纸条没有信封和封缄，拿到的人直接就能看。') : row('版式', sel('orientation', ORIENTATIONS, a.orientation), '竖版：寄出时对折一次再装进信封。横版：平放着装进去。')}
            ${row('纸张', sel('paper', PAPERS, a.paper), mean('paper'))}
            ${row('磨损', sel('wear', WEAR_LABELS, a.wear), '纸边毛糙程度和污渍。只影响纸，不影响字。')}

            <h4>字</h4>
            ${row('字迹', sel('font', Object.fromEntries(Object.entries(HANDS).map(([k, v]) => [k, `${v.label}：${v.desc}`])), a.font), mean('font', '这个人的字写成什么样。英文、法文和中文会自动用各自的字体。'))}
            ${row('字号', sel('size', SIZE_LABELS, a.size), '纸上的字写多大。写信和阅读时都按这个显示；也会告诉 AI（字小而密、字写得很大，读信的人能看出来）。')}
            ${scriptLang(d.language) === 'lat' ? row('中文字号', sel('cjkSize', CJK_SIZE_LABELS, a.cjkSize), '外文信里夹着的中文（比如括号里的翻译）单独的大小。外文手写体为了看得清会放大，中文不跟着放大；觉得中文还是太大，就选“小”或“很小”。只影响阅读和信封动画，写信页是普通文字。') : ''}
            ${row('墨水', `${sel('ink', labelWithWarn('ink', Object.fromEntries(Object.entries(INKS).filter(([k]) => k !== 'custom' || a.ink === 'custom').map(([k, v]) => [k, v.label]))), a.ink)}
                <input type="color" class="epi-ink-picker" data-f="appearance.inkColor" value="${esc(a.inkColor || inkColor(a))}" title="自定义墨水颜色" ${a.ink === 'custom' && !(a.mode || {}).ink ? '' : 'hidden'}>
                <span class="epi-ink-swatch" style="background:${esc(inkColor(a))}"></span>`, mean('ink', `和纸的对比度 ${inkContrast(a).toFixed(1)}${inkContrast(a) < 4.5 ? '，偏浅，建议换深一点的墨水' : '，清楚'}。`))}
            ${row('笔迹抖动', `<select class="text_pole" data-f="appearance.wobble"><option value="">跟随写信人档案</option>${options(WOBBLE_LABELS, String(a.wobble))}</select>`, '每个字轻微的歪斜、高低和墨色深浅，让字看起来是手写的。只在阅读时显示，写信时是普通文字。')}
            ${row('花体', `<label class="checkbox_label"><input type="checkbox" data-act="toggle-flourish-cb" ${a.flourish ? 'checked' : ''}> 称呼和署名用花体</label>`, '阅读时，开头的称呼和结尾的署名换成花体字，正文不变。')}

            ${isNote(d) ? '' : `<h4>信封</h4>
            ${row('信封', sel('envelope', ENVELOPE_LABELS, a.envelope), mean('envelope', '寄信、拆信动画里信封的样子。'))}
            ${row('封缄', sel('wax', labelWithWarn('wax', WAX_LABELS), a.wax), mean('wax'))}`}
            <p class="epi-muted">纸、墨水、封缄和信封的样子都会告诉 AI，收信人会按这些来理解。“含义”多来自 19 世纪欧洲的书信礼仪和中文书信习惯，各地不完全一样。</p>

            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="style-save">把当前样子存为我的款式</button>
                <button class="menu_button epi-primary" data-act="dialog-close">完成</button>
            </div>`, 'epi-dialog-wide');
    }

    // ================= 人物 =================

    renderPeople() {
        const ex = this.expert;
        const cards = this.archive.people.map((p, i) => `
            <div class="epi-person">
                <div class="epi-person-head">
                    <input class="text_pole epi-person-name" data-person="${i}" data-pf="name" value="${esc(p.name)}" placeholder="名字">
                    <label class="checkbox_label"><input type="checkbox" data-person="${i}" data-pf="historical" ${p.historical ? 'checked' : ''}> 真实历史人物</label>
                    <button class="menu_button epi-mini" data-act="person-del" data-i="${i}" title="删除">✕</button>
                </div>
                <div class="epi-grid2">
                    <label>别名<input class="text_pole" data-person="${i}" data-pf="aliases" value="${esc(asText(p.aliases))}" placeholder="同一个人的其他叫法，顿号分隔：文森特、Vincent、梵高"></label>
                    <label>字迹（此人写信时默认）<select class="text_pole" data-person="${i}" data-pf="hand"><option value="">未指定</option>${options(Object.fromEntries(Object.entries(HANDS).map(([k, v]) => [k, `${v.label}　${v.desc}`])), p.hand)}</select></label>
                    <label>绑定的款式（此人写的新信整套用它）<select class="text_pole" data-person="${i}" data-pf="style"><option value="">不绑定</option>${[...STYLE_PACKS, ...(this.archive.styles || [])].map(s => `<option value="${esc(s.id)}" ${s.id === p.style ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
                    <label>笔迹抖动（字写得稳不稳）<select class="text_pole" data-person="${i}" data-pf="wobble"><option value="">按字迹默认</option>${options(WOBBLE_LABELS, String(p.wobble))}</select></label>
                </div>
                <details class="epi-sec" data-sec="person-${i}" ${this.openSections.has(`person-${i}`) ? 'open' : ''}>
                    <summary>文风档案 ${p.styleNotes || p.styleSamples.length ? `<span class="epi-muted">（${p.styleSamples.length} 段样本）</span>` : '<span class="epi-muted">（未填写）</span>'}</summary>
                    <label>参考的书信集<input class="text_pole" data-person="${i}" data-pf="styleSource" value="${esc(p.styleSource)}" placeholder="如：梵高书信（致提奥）"></label>
                    <label>文风要点<textarea class="text_pole" rows="5" data-person="${i}" data-pf="styleNotes" placeholder="怎么称呼对方、怎么结尾、句子长短、常谈什么、对不同的人口吻有什么不同……">${esc(p.styleNotes)}</textarea></label>
                    <label>书信样本<textarea class="text_pole" rows="6" data-person="${i}" data-pf="styleSamples" placeholder="粘贴此人真实书信的片段。多段之间用单独一行 --- 隔开。&#10;写回信时会随机挑几段给 AI 参考口吻。">${esc(p.styleSamples.join('\n---\n'))}</textarea></label>
                    ${ex ? `<label>常用书信语言<input class="text_pole" data-person="${i}" data-pf="language" value="${esc(p.language)}" placeholder="法语（中文显示）"></label>` : ''}
                </details>
            </div>`).join('');
        return `
            <p class="epi-muted">同一个人的不同叫法写成别名，这样“提奥”“Theo”“提奥·梵高”会被当作同一个人；角色卡的名字也按这里匹配。<br>
            填了「文风档案」的人，写回信时会更像本人。真实历史人物勾上之后，AI 会参照此人现存书信的口吻。</p>
            <div class="epi-toolbar">
                <button class="menu_button" data-act="person-add">＋ 添加人物</button>
                <button class="menu_button" data-act="person-collect">从信件中收集人名</button>
                <button class="menu_button" data-act="person-example" data-key="vangogh">载入示例：文森特·梵高</button>
            </div>
            ${cards || '<div class="epi-empty">还没有人物。</div>'}`;
    }

    // ================= 信箱（右下角的到信提醒） =================

    mountPostbox() {
        const box = document.createElement('div');
        box.id = 'epi-postbox';
        box.hidden = true;
        document.body.appendChild(box);
        this.postbox = box;
        box.addEventListener('click', e => this.onPostboxClick(e));
    }

    // 这个聊天里相关的信：没有绑定聊天的，或者就是在这个聊天里寄出的
    chatLetters() {
        const chatId = this.hooks.getChatId();
        const sc = this.hooks.getScope?.();
        return Object.values(this.archive.letters).filter(l => (!sc || l.scope === sc.key) && l.delivery && (!l.delivery.chatId || l.delivery.chatId === chatId));
    }

    renderPostbox() {
        const box = this.postbox;
        if (!box) return;
        // 角色回复里寄给你、还封着的信（两种模式都有）
        const sealed = this.hooks.getSealed?.() || [];
        const sealedItems = sealed.map(s => s.received
            ? `<div class="epi-pb-item epi-pb-new">
                <div>📬 你收到了 <b>${esc(s.author)}</b> 的信${s.letterIds.length > 1 ? `（${s.letterIds.length} 封）` : ''}</div>
                ${s.letterIds.map(id => this.archive.letters[id]?.envNote).filter(Boolean).map(n => `<div class="epi-pb-envnote">✉ 信封上写着：「${esc(n)}」</div>`).join('')}
                <div class="epi-pb-actions"><button class="menu_button" data-pb="unseal" data-mes="${s.mesId}">拆开</button></div></div>`
            : `<div class="epi-pb-item">
                <div>✉ <b>${esc(s.author)}</b> 写了一封给你的信，还没到你手里。</div>
                <div class="epi-muted">剧情里写到你收到了，就会提醒你拆。</div>
                <div class="epi-pb-actions"><button class="menu_button epi-mini" data-pb="unseal" data-mes="${s.mesId}" title="剧情里其实已经收到了，现在就拆">已经收到了，拆开</button></div></div>`);
        if (!this.expert) {
            // 简单模式没有寄送，只有来信
            this.finishPostbox(sealedItems, sealedItems.length);
            return;
        }
        const letters = this.chatLetters();
        const arrived = letters.filter(l => l.delivery.status === 'arrived');
        const follow = letters.filter(l => l.delivery.status === 'viewed' && l.delivery.followup);
        const transit = letters.filter(l => l.delivery.status === 'transit');
        const atVia = letters.filter(l => l.delivery.status === 'atVia' && !l.delivery.viaHidden);
        const viaFollow = letters.filter(l => l.delivery.viaFollowup && l.delivery.status !== 'atVia');
        const held = letters.filter(l => l.delivery.status === 'held' || (l.delivery.status === 'atVia' && l.delivery.viaHidden)); // 收起来的转交提醒也放这里
        const queued = (this.hooks.getInbox?.() || []).filter(i => this.archive.letters[i.letterId]);
        if (!arrived.length && !follow.length && !transit.length && !atVia.length && !viaFollow.length && !held.length && !queued.length && !sealedItems.length) { this.finishPostbox([], 0); return; }
        const items = [...sealedItems];
        for (const i of queued) {
            const l = this.archive.letters[i.letterId];
            items.push(`<div class="epi-pb-item">
                <div>📖 下一次生成时，<b>${esc(i.reader)}</b> 会读到 ${esc(l.author)} 的信${i.peek ? '（拆开了别人托转交的信）' : ''}。</div>
                ${l.shell ? '<div class="epi-warn">⚠ 这是空壳信，正文还没写。现在 AI 只会写到拆开为止；写好正文以后，下一次生成就会读到。</div>' : '<div class="epi-muted">原文直接交给 AI，不发进聊天。</div>'}
                <div class="epi-pb-actions">${l.shell ? `<button class="menu_button epi-mini" data-pb="write" data-id="${esc(l.id)}">写正文</button>` : `<button class="menu_button epi-mini" data-pb="open-text" data-id="${esc(l.id)}">看原文</button>`}</div></div>`);
        }
        for (const l of atVia) items.push(this.viaItem(l));
        for (const l of viaFollow) {
            const dv = l.delivery;
            const what = dv.status === 'withheld' ? `${esc(dv.via)} 把信扣下了` : dv.status === 'held' ? `${esc(dv.via)} 先把信留着` : `${esc(dv.via)} 把信转交出去了`;
            items.push(`<div class="epi-pb-item">
                <div>🤝 ${what}${dv.opened ? '（拆看过）' : ''}。</div>
                <div class="epi-pb-actions">
                    <button class="menu_button" data-pb="via-return" data-id="${esc(l.id)}" title="插入一句旁白：镜头回到写信人这边">↩ 回到 ${esc(l.author)} 这边</button>
                    <button class="menu_button epi-mini" data-pb="via-dismiss" data-id="${esc(l.id)}" title="收起">✕</button>
                </div></div>`);
        }
        for (const l of arrived) {
            const reader = l.delivery.reader || l.recipients[0] || '';
            const when = l.delivery.arrivedAt || l.delivery.eta || '';
            if (this.isMe(reader)) {
                items.push(`<div class="epi-pb-item epi-pb-new">
                    <div>📬 ${when ? `${esc(when)}，` : ''}你收到了 <b>${esc(l.author)}</b> 的${l.inReplyTo ? '回信' : '来信'}</div>
                    <div class="epi-pb-actions">
                        <button class="menu_button" data-pb="open" data-id="${esc(l.id)}">拆开看</button>
                        <button class="menu_button" data-pb="post" data-id="${esc(l.id)}" title="作为 ${esc(l.author)} 的消息放进聊天">放进聊天</button>
                    </div></div>`);
            } else {
                items.push(`<div class="epi-pb-item epi-pb-new">
                    <div>📬 ${when ? `${esc(when)}，` : ''}<b>${esc(reader)}</b> 收到了 ${esc(l.author)} 的信</div>
                    <div class="epi-pb-actions">
                        <button class="menu_button" data-pb="switch" data-id="${esc(l.id)}" title="镜头切到 ${esc(reader)} 那边，看收信、读信的反应">切过去看收信反应</button>
                        <button class="menu_button" data-pb="later" data-id="${esc(l.id)}" title="先不看，信已经送到了">不看了</button>
                    </div></div>`);
            }
        }
        for (const l of follow) {
            const reader = l.delivery.reader || l.recipients[0] || '';
            items.push(`<div class="epi-pb-item">
                <div>刚才看了 <b>${esc(reader)}</b> 读信。</div>
                <div class="epi-pb-actions">
                    <button class="menu_button" data-pb="return" data-id="${esc(l.id)}" title="插入一句旁白：镜头回到写信人这边">↩ 回到 ${esc(l.author)} 这边</button>
                    <button class="menu_button" data-pb="reply" data-id="${esc(l.id)}">让 ${esc(reader)} 写回信</button>
                    <button class="menu_button epi-mini" data-pb="dismiss" data-id="${esc(l.id)}" title="收起">✕</button>
                </div></div>`);
        }
        if (transit.length || held.length) {
            items.push(`<details class="epi-pb-transit" ${this.postboxOpen ? 'open' : ''}>
                <summary>${[transit.length ? `📮 在途 ${transit.length} 封` : '', held.length ? `🤝 压在转交人手里 ${held.length} 封` : ''].filter(Boolean).join(' · ')}</summary>
                ${transit.map(l => `<div class="epi-pb-row"><span>${esc(l.author)} → ${esc(l.recipients.join('、'))}${l.delivery.via ? `（经 ${esc(l.delivery.via)}）` : ''}：${esc(this.etaText(l))}</span>
                    <button class="menu_button epi-mini" data-pb="deliver" data-id="${esc(l.id)}">现在送达</button></div>`).join('')}
                ${held.map(l => `<div class="epi-pb-row"><span>${esc(l.author)} → ${esc(l.recipients.join('、'))}：${esc(l.delivery.via)} 先留着${l.delivery.opened ? '（拆看过）' : ''}</span>
                    ${this.isMe(l.delivery.via) ? `<button class="menu_button epi-mini" data-pb="via-forward" data-id="${esc(l.id)}" title="你决定转交">转交</button>` : ''}
                    <button class="menu_button epi-mini" data-pb="via-deliver" data-id="${esc(l.id)}" title="剧情里已经送到了：直接记成送达">已送到</button></div>`).join('')}
            </details>`);
        }
        this.finishPostbox(items, items.length - (transit.length || held.length ? 1 : 0) + transit.length + held.length);
        box.querySelector('details')?.addEventListener('toggle', ev => { this.postboxOpen = ev.target.open; });
    }

    // 信箱提醒：上面一条标题栏可以收起；收起后只剩一枚小圆片（点开再展开）；设置里也能整个关掉
    finishPostbox(items, count) {
        const box = this.postbox;
        const s = this.hooks.getSettings();
        if (!items.length || s.postbox === false) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;
        if (s.postboxMin) {
            box.classList.add('epi-pb-min');
            box.innerHTML = `<button class="epi-pb-pill" data-pb="pb-max" title="展开书信簿的提醒">📬 ${count}</button>`;
            return;
        }
        box.classList.remove('epi-pb-min');
        box.innerHTML = `<div class="epi-pb-head"><span>📬 书信簿提醒 · ${count}</span>
            <button class="menu_button epi-mini" data-pb="pb-min" title="收起成右下角一个小圆片，点它再展开">— 收起</button></div>
            <div class="epi-pb-list">${items.join('')}</div>`;
    }

    // 信在转交人手里
    viaItem(l) {
        const dv = l.delivery;
        const via = esc(dv.via);
        const to = esc(l.recipients.join('、'));
        const when = dv.viaArrivedAt ? `${esc(dv.viaArrivedAt)}，` : '';
        const id = esc(l.id);
        const today = normalizeDate(this.hooks.getStoryDate());
        const late = dv.viaDeadline && today && today > normalizeDate(dv.viaDeadline);
        const deadline = dv.viaDeadline ? `<div class="${late ? 'epi-warn' : 'epi-muted'}">⏰ ${late ? `已经过了最晚转交日 ${esc(dv.viaDeadline)}，收信人会晚收到` : `最晚 ${esc(dv.viaDeadline)} 要${dv.opened ? '' : '看完、'}转交出去，${esc(to)} 才能在 ${esc(dv.target)} 前收到`}</div>` : '';
        const btn = (act, text, title = '', cls = '') => `<button class="menu_button ${cls}" data-pb="${act}" data-id="${id}" ${title ? `title="${esc(title)}"` : ''}>${text}</button>`;
        const decide = `
            ${dv.opened ? '' : btn('via-peek', '拆开看', `${dv.via} 拆开了这封信`)}
            ${btn('via-forward', `转交给 ${to}…`)}
            ${btn('via-later', '先留着', '暂时不交，以后还可以再转交')}
            ${btn('via-withhold', '不转交', '扣下这封信，收信人不会收到')}`;
        if (this.isMe(dv.via)) {
            return `<div class="epi-pb-item epi-pb-new">
                <div>🤝 ${when}<b>${esc(l.author)}</b> 托你把一封信转交给 <b>${to}</b>。${dv.opened ? '你已经拆开看过了。' : '信是封着的。'}</div>
                ${deadline}
                <div class="epi-pb-actions">${decide}</div></div>`;
        }
        const g = dv.viaGuess;
        const guess = g ? `<div class="epi-pb-guess">目前：${dv.opened ? '已经拆开看过，' : ''}还没决定怎么处理${g.note ? `——${esc(g.note)}` : ''}</div>` : '';
        const waiting = `<div class="epi-muted">拆不拆、交不交由 ${via} 在剧情里决定，书信簿每层都会看一眼，照剧情办。</div>`;
        return `<div class="epi-pb-item epi-pb-new">
            <div>🤝 ${when}<b>${via}</b> 拿到了 ${esc(l.author)} 托 TA 转交给 ${to} 的信${dv.opened ? '，已经拆开看过了' : ''}。</div>
            ${deadline}${waiting}${guess}
            <div class="epi-pb-actions">
                ${dv.viaViewed ? '' : btn('via-switch', `切过去看 ${via} 怎么处理`, `镜头切到 ${dv.via} 那边。TA 不知道信的内容，拆不拆、交不交由 TA 自己决定`)}
                ${btn('via-deliver', `其实已经交到 ${to || '收信人'} 手里了`, '剧情里这封信已经送到了：直接记成送达')}
                ${btn('via-hide', '✕', '收起这条提醒（信还在转交人手里，可以在下面“压在转交人手里”里找到）', 'epi-mini')}

            </div></div>`;
    }

    // 转交的对话框
    openForwardDialog(id) {
        const l = this.archive.letters[id];
        if (!l?.delivery) return;
        const dv = l.delivery;
        const s = this.hooks.getSettings();
        const base = this.hooks.getStoryDate() || dv.viaArrivedAt || l.writtenAt;
        const mode = dv.mode === 'instant' ? 'instant' : dv.mode;
        this.open('list');
        this.openDialog(`
            <h3>${esc(dv.via)} 把信转交给 ${esc(l.recipients.join('、'))}</h3>
            ${this.deliveryFields('epi-fwd', { base, arrival: addDays(base, dv.leg2?.days ?? 1) || '', floors: dv.leg2?.floors || s.delivery.floors, mode })}
            ${dv.opened ? `<label class="checkbox_label"><input type="checkbox" id="epi-fwd-reseal"> 拆过的信重新封好了（收信人看不出被拆过）</label>` : ''}
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="forward-confirm" data-id="${esc(l.id)}">转交</button>
            </div>`);
    }

    confirmForward(id) {
        const l = this.archive.letters[id];
        const dv = this.readDelivery('epi-fwd');
        if (dv.mode === 'date' && !normalizeDate(dv.arrival)) { toastr?.warning('送达日期要写成 1889-06-17 这样的格式'); return; }
        const resealed = !!this.root.querySelector('#epi-fwd-reseal')?.checked;
        this.closeDialog();
        this.hooks.forwardLetter(l, dv, { resealed });
        this.refresh();
    }

    async onPostboxClick(e) {
        const el = e.target.closest('[data-pb]');
        if (!el) return;
        if (el.dataset.pb === 'unseal') { await this.hooks.unseal(parseInt(el.dataset.mes, 10)); return; }
        if (el.dataset.pb === 'pb-min' || el.dataset.pb === 'pb-max') { this.setS('postboxMin', el.dataset.pb === 'pb-min'); this.renderPostbox(); return; }
        const l = this.archive.letters[el.dataset.id];
        if (!l) return;
        const act = el.dataset.pb;
        if (act === 'open') {
            this.open('list');
            await this.openReaderWithAnim(l.id, { force: true });
        } else if (act === 'post') {
            l.delivery.status = 'viewed';
            this.store.save();
            await this.hooks.postReplyToChat(l);
        } else if (act === 'switch') {
            await this.hooks.switchToRecipient(l);
        } else if (act === 'later') {
            l.delivery.status = 'viewed';
            this.store.save();
        } else if (act === 'return') {
            l.delivery.followup = false;
            this.store.save();
            await this.hooks.postSceneReturn(l);
        } else if (act === 'reply') {
            l.delivery.followup = false;
            this.store.save();
            this.open('list');
            this.openReplyDialog(l.id);
        } else if (act === 'dismiss') {
            l.delivery.followup = false;
            this.store.save();
        } else if (act === 'deliver') {
            this.hooks.deliverNow(l.id);
        } else if (act === 'write') {
            this.open('list');
            this.startEdit(l.id);
        } else if (act === 'open-text') {
            this.open('list');
            this.openReader(l.id);
        } else if (act === 'via-switch') {
            await this.hooks.switchToVia(l);
        } else if (act === 'via-peek') {
            if (this.isMe(l.delivery.via)) {
                await this.hooks.letViaRead(l, { post: false });
                this.open('list');
                this.root.classList.add('epi-hidden');
                if (this.hooks.getSettings().animations) await playOpen(l, { render: this.renderOpts(l) });
                this.root.classList.remove('epi-hidden');
                this.openReader(l.id);
            } else {
                await this.hooks.letViaRead(l);
            }
        } else if (act === 'via-forward') {
            this.openForwardDialog(l.id);
        } else if (act === 'via-hide') {
            l.delivery.viaHidden = true;
            this.store.save();
            this.renderPostbox();
        } else if (act === 'via-deliver') {
            await this.hooks.saveDelivery?.(l.id, { state: 'delivered', via: l.delivery.via || '', arrivedAt: this.hooks.getStoryDate?.() || l.delivery.viaArrivedAt || '' });
            this.renderPostbox();
            this.refresh();
        } else if (act === 'via-later' || act === 'via-withhold') {
            this.hooks.setViaAction(l, act === 'via-later' ? 'later' : 'withhold');
        } else if (act === 'via-apply') {
            await this.hooks.applyViaDecision(l, l.delivery.viaGuess);
        } else if (act === 'via-return') {
            l.delivery.viaFollowup = false;
            this.store.save();
            await this.hooks.postSceneReturn(l);
        } else if (act === 'via-dismiss') {
            l.delivery.viaFollowup = false;
            this.store.save();
        }
        this.renderPostbox();
    }

    // ================= 设置 =================

    renderSettings() {
        const s = this.hooks.getSettings();
        const api = s.api;
        const ex = this.expert;
        const aiOff = s.useAI === false;
        const injOff = s.enabled === false;
        const chk = (key, label, hint = '') => `<label class="checkbox_label" title="${esc(hint)}"><input type="checkbox" data-s="${key}" ${this.getS(key) ? 'checked' : ''}> ${label}</label>`;
        const profiles = listProfiles();
        const storyDate = this.hooks.getStoryDate();
        return `
            <div class="epi-settings">
            <div class="epi-sec-tools"><a href="#" data-act="sec-all" data-open="1">全部展开</a> · <a href="#" data-act="sec-all" data-open="0">全部收起</a></div>
            <section class="epi-sec-card epi-master">
                <h4>🔌 总开关</h4>
                ${chk('enabled', '给 AI 注入内容', '暗号把信接进你的消息、生成时注入信件、世界书里的读信记忆。关掉以后 AI 完全看不到书信簿里的东西（世界书里书信簿写的条目也会停用，打开再恢复）。')}
                ${chk('useAI', '调用 AI 接口', '整理读信记忆、记录剧情里信的经过、AI 填信头、更新状态、识别聊天里的信、翻译、代写回信……都要调用 AI。关掉以后这些都不做，也不花任何调用。')}
                ${s.enabled === false && s.useAI === false ? '<p class="epi-warn">两个都关了：书信簿现在只是一个记录本——写信、存档、时间线、寄送状态、信在谁手里都自己记，不会给 AI 看，也不会调用 AI。</p>' : '<p class="epi-muted">两个都关掉，书信簿就只当记录本用：写信、存档、时间线都照常，自己记、自己改。</p>'}
            </section>


            <details class="epi-sec-card" data-sec="set-code" ${this.secOpen('set-code')}>
                <summary><h4>🔑 暗号</h4><span class="epi-sec-sum">${esc(this.secSummary('code'))}</span></summary>
                <p>每封信都有一个暗号，比如 <b>【信1】</b>。在聊天里写上它（连括号一起），那一轮生成时 AI 就会读到这封信的全文；没写暗号，就不会注入。</p>
                <label>暗号怎么生效<select class="text_pole" data-s="codeMode">
                    <option value="embed" ${s.codeMode !== 'inject' ? 'selected' : ''}>把信的全文接在你的消息后面，聊天里折叠成“✉ 某某的信”（最稳，推荐）</option>
                    <option value="inject" ${s.codeMode === 'inject' ? 'selected' : ''}>不改你的消息，只在生成时悄悄注入（有些预设会把它挤掉）</option>
                </select></label>
                <p class="epi-muted">暗号在写信页的信头里改，信件列表和阅读页里点一下就能复制。暗号本身不会出现在 AI 的回复里。${ex ? '高级模式下，暗号和下面的自动注入、寄送功能同时生效。' : '想要寄送（信在路上走几天）、托人转交、按“谁读过”自动注入，切到「高级」模式。'}</p>
            </details>

            <details class="epi-sec-card" data-sec="set-display" ${this.secOpen('set-display')}>
                <summary><h4>🖋 显示</h4><span class="epi-sec-sum">${esc(this.secSummary('display'))}</span></summary>
                <label>写信时的字号<select class="text_pole" data-s="editZoom">${[0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3].map(z => `<option value="${z}" ${Math.abs(this.editZoom() - z) < 0.01 ? 'selected' : ''}>${Math.round(z * 100)}%${z === 0.9 ? '（默认）' : ''}</option>`).join('')}</select></label>
                <label>模式<select class="text_pole" data-s="mode"><option value="simple" ${s.mode === 'simple' ? 'selected' : ''}>简单：存档信件 + 暗号</option><option value="expert" ${s.mode === 'expert' ? 'selected' : ''}>高级：寄送、转交、知情过滤、自动注入，以及段落、流转、注入预览</option></select></label>
                ${chk('fab', '屏幕上的悬浮按钮（点一下打开书信簿，按住可以拖到别处）')}
                ${chk('postbox', '显示右下角的书信簿提醒（到信、在途、转交）', '关掉以后这些提醒都不弹出来；信件的状态照样会更新，在信件列表里看。平时嫌挡可以在提醒上点「— 收起」，收成一个小圆片。')}
                ${chk('autoBlurb', '保存时自动让 AI 写一句话简介', '默认关。关着的时候简介空着就按“谁哪天写给谁的信”称呼；想要 AI 写，在信头点「✨ AI 概括」。')}
                <div class="epi-ms-set">
                    <b>📝 写稿 / 导入 txt 稿件</b><span class="epi-muted">（信件列表上面的按钮。新稿是一张没有收信人的纸条，放进下面的文件夹）</span>
                    <div class="epi-row">
                        <label>写信人 <input class="text_pole" data-s="manuscript.author" value="${esc(s.manuscript?.author || '')}" placeholder="${esc(this.manuscriptPreset().author || '空着就自动猜')}"></label>
                        <label>文件夹 <input class="text_pole" data-s="manuscript.folder" value="${esc(s.manuscript?.folder || '文章')}"></label>
                        <label>纸 <select class="text_pole" data-s="manuscript.style">${Object.entries(NOTE_STYLES).filter(([k]) => k !== 'custom').map(([k, v]) => `<option value="${k}" ${(s.manuscript?.style || 'grid') === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
                    </div>
                    <span class="epi-muted">写信人空着：用这个文件夹里没写收信人的稿子最常署的名字，一份都没有就用你在酒馆里的名字。</span>
                </div>
                ${chk('pageBreaks', '阅读页里分页：在换页的地方画一道线，写着“第 1 张 · 背面”', '关掉以后正文连着显示，不画分页线；写信页下面的字数和张数照常显示。')}
                <div class="epi-row epi-pagecap" title="写信页下面显示“几张信纸”、阅读页画分页线时，一面大约能写多少。空着就按字号、横竖版自动估（中文约 400 字、外文约 260 词）。写信页下面「纸」旁边也能直接改。">
                    <span>一面信纸大约写</span>
                    <input class="text_pole" type="number" min="0" step="10" data-s="pageCapZh" value="${Number(s.pageCapZh) || ''}" placeholder="自动"><span>个中文字</span>
                    <input class="text_pole" type="number" min="0" step="10" data-s="pageCapLat" value="${Number(s.pageCapLat) || ''}" placeholder="自动"><span>个外文词</span>
                </div>
                ${chk('animations', '寄信时的封缄动画、收信时的拆信动画')}
                ${chk('jitter', '手写随机感（阅读时每个字轻微的歪斜和墨色深浅）')}
                ${chk('onlineFonts', '在线加载中文书信字体（霞鹜文楷、思源宋体、马善政楷书）', '英文和法文字体已随插件附带；中文字体从 jsDelivr 按需加载，只下载用到的字。关闭后用电脑自带的楷体和宋体（刷新后生效）。')}
            </details>

            <details class="epi-sec-card ${aiOff ? 'epi-sec-off' : ''}" data-sec="set-memory" ${this.secOpen('set-memory')}>
                <summary><h4>🧠 读信的记忆</h4><span class="epi-sec-sum">${esc(this.secSummary('memory'))}</span></summary>
                ${aiOff ? '<p class="epi-warn epi-off-note">⛔ 「总开关」里关掉了调用 AI 接口，这一组暂时不起作用。</p>' : ''}
                <p>角色在剧情里读完一封信（用暗号把信交给 AI 的那一轮${ex ? '，或者信送到、转交人偷看' : ''}），书信簿会再请 AI 整理一段“这个人记得什么”：在意的地方、记住的几句原话、当时的联想、读完做了什么。</p>
                <label>什么时候自动整理<select class="text_pole" data-s="memory.when">
                    <option value="first" ${s.memory?.when === 'first' ? 'selected' : ''}>有人第一次读这封信时（省调用，推荐）</option>
                    <option value="every" ${s.memory?.when === 'every' ? 'selected' : ''}>每次有人读都整理（重读也会补进记忆）</option>
                    <option value="off" ${s.memory?.when === 'off' ? 'selected' : ''}>不自动，只在阅读页手动整理</option>
                </select></label>
                <p class="epi-muted">每整理一封信，调用一次上面设置的 AI 接口。“第一次读时”：这封信在这一轮的回复里出现了还没有记忆的人，才会整理。整理时也会顺便记下信最后放在哪、在谁手里。</p>
                ${chk('memory.trackEvents', '用暗号读到信的那一轮，让 AI 记下剧情里这封信发生了什么（写好、寄出、收到、读、转交），记进时间线', '同一次调用里完成，不额外花调用。寄出、收到会顺便改「📮 寄送」，剧情日期往前走了也会跟上；这些都可以自己再改。换回复、删消息时会撤回。')}
                ${chk('memory.worldbook', '把记忆写进这个聊天的世界书', '写进聊天绑定的世界书；没绑定就自动建一本。每人每封信一条，关键词是“写信人+信”、暗号、标题和你填的关键词，按深度插入。')}
                ${this.wiTargetHtml()}
                ${chk('memory.compact', '省 token：世界书里的记忆写得精简一点', '每段记忆只放一句话概括、记得的一两句原话、新知道的事和信在哪，不放整段回忆。记忆本身不变，随时可以切回来。')}
                ${this.tokenStatsHtml()}
                ${chk('memory.noCopy', '把信交给 AI 时提一句“禁止照抄、复制信的原文，只概括内容”', '默认关。勾上以后，用暗号读信、信送到时的读信提示、重读原文的世界书条目里，都会加一句：不要把信里的段落整句整句搬进回复，用读信人的反应和自己的话转述，最多摘一两个短句。AI 老是把整封信复述一遍时可以开。')}
                ${chk('memory.rereadText', '信还在角色手里时，TA 说要拿出来重读，世界书给出原文', '只在信“收着 / 随身带着”、而且拿着信的人读过它时才有。关键词是“重读 / 拿出 / 翻出……”挨着写信人、暗号或标题。信烧了、丢了、交出去了，就没有这一条，只剩记忆。')}
                <label>世界书条目插入深度<input class="text_pole epi-num" type="number" min="0" max="50" data-s="memory.depth" value="${esc(s.memory?.depth ?? 4)}"></label>
                <div class="epi-row"><button class="menu_button" data-act="mem-backfill" ${this.hooks.hasChat() ? '' : 'disabled'} title="找出这个聊天里以前用暗号读过、还没有记忆的信，从当时那几层整理">📜 给过去读过的信补记忆</button></div>
                <div class="epi-row"><button class="menu_button" data-act="fill-open" title="给更新之前的旧信补上一句话简介、读信人的分量和“新知道的事”">🧩 一键补全旧信…</button></div>
                ${this.fillOpen ? this.fillPanelHtml() : ''}
                <div class="epi-row"><button class="menu_button" data-act="mem-clear-open">🗑 清除记忆…</button><span class="epi-muted">不用 AI 也能用。</span></div>
                ${this.memClearOpen ? `<div class="epi-inline epi-memclear">
                    <p>清除哪些（清除前会自动备份一份档案，在「档案与备份」里能恢复）：</p>
                    <label class="checkbox_label"><input type="checkbox" id="epi-mc-mem" checked> 🧠 读后的记忆（世界书里对应的条目一起删）</label>
                    <label class="checkbox_label"><input type="checkbox" id="epi-mc-ev"> 🕰 AI 记下的经过（你自己记的不删）</label>
                    <label class="checkbox_label"><input type="checkbox" id="epi-mc-sug"> 📍 “信在谁手里”的 AI 建议（你填的不删）</label>
                    <label class="checkbox_label"><input type="radio" name="epi-mc-scope" value="chat" ${this.hooks.hasChat() ? 'checked' : 'disabled'}> 只清这个聊天的</label>
                    <label class="checkbox_label"><input type="radio" name="epi-mc-scope" value="all" ${this.hooks.hasChat() ? '' : 'checked'}> 所有聊天的</label>
                    <div class="epi-inline-actions"><button class="menu_button" data-act="mem-clear-open">取消</button><button class="menu_button epi-danger" data-act="mem-clear-run">清除</button></div>
                </div>` : ''}
                <p class="epi-muted">记忆功能之前读过的信：这个按钮会找出这个聊天里用暗号读过的信，从当时那几层补上。没用暗号、是在剧情里直接写出来的信，到那封信的阅读页点“📜 从过去的楼层找”，可以挑楼层，也可以直接填楼层号。</p>
                <p class="epi-muted">世界书里放的是记忆，所以角色“想起来”的是 TA 当时记住的东西，像真人一样会记不全；只有信还在 TA 手里、TA 拿出来重读时，才给原文。你自己要让 AI 逐字读，还是写暗号。同一个人读过同一位写信人好几封信时，平时只放一份“来信一览”，说到具体哪一封（日期、月份、标题、暗号）才放那封的详细记忆。换回复、删消息时，那一层整理出的记忆会自动撤回。</p>
            </details>

            <details class="epi-sec-card ${aiOff ? 'epi-sec-off' : ''}" data-sec="set-letters" ${this.secOpen('set-letters')}>
                <summary><h4>✉ 收信与写信</h4><span class="epi-sec-sum">${esc(this.secSummary('letters'))}</span></summary>
                ${aiOff ? '<p class="epi-warn epi-off-note">⛔ 「总开关」里关掉了调用 AI 接口，这一组暂时不起作用。</p>' : ''}
                ${ex ? chk('autoKeywords', '保存信件时，自动用 AI 给没有关键词的段落生成检索关键词') : ''}
                ${ex ? chk('detectArrival', '剧情里写到收信、拆信时，自动把信的原文交给 AI', '角色的回复（包括它的思考过程）或你自己的消息里，写到收信人收到信（名字 + 收信/来信/拆信等说法 + 送达日期，或者信已经到了），就把原文发进聊天让角色读；写到转交人拆信、转交、扣下，也会照办。还会提醒 AI：已经送到但还没读的信不要自己编内容。') : ''}
                ${chk('sealIncoming', '角色写给你的信：先藏起来，剧情里收到了再拆（拆信动画以后才看得到内容）', '按格式认出“称呼是你”的信（称呼要对得上你的用户名，或者高级模式「人物」页里你的别名）。认出以后存进档案，聊天里只把信的那几段藏起来，旁白照常显示。之后剧情里写到你收到了（AI 的回复、思考，或者你自己写“我收到了信”），右下角提醒你拆；点「拆开」播放拆信动画、打开信纸，藏起来的那几段才露出来。开着流式输出时，一写到给你的称呼，那条消息会先模糊掉。')}
                ${chk('noteDetect', '自动认出角色回复里写的纸条 / 便签', '旁白里先出现“纸条的叫法”，后面紧跟着“纸上写了字的说法”，再接引号或引用块（> ……），引号里的字就记成一张便条。比如：纸条上写着：「……」、便签上只写了一句：“……”。光有冒号、破折号，或者引号后面跟着“他说 / 她问”的，都不算。')}
                ${s.noteDetect !== false ? `<div class="epi-note-vocab">
                    <label>纸条的叫法<span class="epi-muted">（用顿号、逗号或换行隔开；自己加的词，比如“火柴盒”，就会记成“写在一张火柴盒上”的纸条）</span>
                        <textarea class="text_pole" rows="2" data-s="noteWords">${esc(s.noteWords || DEFAULT_NOTE_WORDS.join('、'))}</textarea></label>
                    <label>“纸上写了字”的说法<span class="epi-muted">（后面可以再跟几个字，比如“写了”也能认出“写了几个字：”；以冒号结尾的，冒号后面就得是引号）</span>
                        <textarea class="text_pole" rows="2" data-s="noteWritten">${esc(s.noteWritten || DEFAULT_NOTE_WRITTEN.join('、'))}</textarea></label>
                    <div class="epi-row"><button class="menu_button epi-mini" data-act="note-vocab-reset">恢复默认</button><span class="epi-muted">留空也是用默认的。</span></div>
                </div>` : ''}
                ${chk('describeLook', '读信时把信的样子告诉 AI（信纸、墨水、字迹、字号、信封、封口）', '角色收信、读信时，AI 会知道这封信摸上去、看上去是什么样，比如字写得潦草发抖、纸很旧、封着火漆。正文永远会给。')}
                ${chk('autoFill', '写新信时让 AI 自动填信头（写信人、收信人、日期、地点、语言）', '根据最近的剧情推断，并估算路上要走几天。你自己改过的格子不会被覆盖。写信页里随时可以点「✨ AI 填写」重新填。')}
            </details>

            <details class="epi-sec-card ${aiOff ? 'epi-sec-off' : ''}" data-sec="set-api" ${this.secOpen('set-api')}>
                <summary><h4>🤖 AI 接口</h4><span class="epi-sec-sum">${esc(this.secSummary('api'))}</span></summary>
                ${aiOff ? '<p class="epi-warn epi-off-note">⛔ 「总开关」里关掉了调用 AI 接口，这一组暂时不起作用。</p>' : ''}
                <p class="epi-muted">写回信、翻译、生成关键词、从聊天里识别信件、推算剧情日期，都用这里设置的接口。可以和你聊天用的 API 分开，比如聊天用好的模型，这些杂事用便宜的模型。</p>
                <label>使用<select class="text_pole" data-s="api.mode">${options(API_MODES, api.mode)}</select></label>
                ${api.mode === 'profile' ? `
                    <label>连接配置<select class="text_pole" data-s="api.profileId"><option value="">请选择</option>${profiles.map(p => `<option value="${esc(p.id)}" ${p.id === api.profileId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
                    ${profiles.length ? '' : '<p class="epi-warn">还没有连接配置。在酒馆顶部的“API 连接”里设好一套接口后，点“连接配置”旁的“+”保存，就会出现在这里。</p>'}` : ''}
                ${api.mode === 'custom' ? `
                    <label>接口地址<input class="text_pole" data-s="api.url" value="${esc(api.url)}" placeholder="如 https://api.deepseek.com/v1"></label>
                    <label>密钥（API Key）<input class="text_pole" type="password" data-s="api.key" value="${esc(api.key)}" placeholder="sk-…" autocomplete="off"></label>
                    <label>模型<div class="epi-row"><input class="text_pole" data-s="api.model" value="${esc(api.model)}" list="epi-model-list" placeholder="如 deepseek-chat"><button class="menu_button" data-act="api-models">获取模型列表</button></div></label>
                    <datalist id="epi-model-list">${(this.modelList || []).map(m => `<option value="${esc(m)}">`).join('')}</datalist>
                    <p class="epi-muted">任何兼容 OpenAI 格式的接口都可以（DeepSeek、硅基流动、OpenRouter、本地的 Ollama 等）。请求经由酒馆服务端转发。密钥保存在酒馆的设置文件里。</p>` : ''}
                <div class="epi-grid2">
                    <label>最多生成多少 token<input class="text_pole" type="number" min="200" max="32000" step="100" data-s="api.maxTokens" value="${esc(api.maxTokens)}"></label>
                    ${api.mode === 'custom' ? `<label>温度<input class="text_pole" type="number" min="0" max="2" step="0.1" data-s="api.temperature" value="${esc(api.temperature)}"></label>` : ''}
                </div>
                <div class="epi-row"><button class="menu_button" data-act="api-test">测试连接</button><span class="epi-muted" data-role="api-result"></span></div>
            </details>

            <details class="epi-sec-card" data-sec="set-delivery" ${this.secOpen('set-delivery')} ${ex ? '' : 'hidden'}>
                <summary><h4>📮 寄信与送达</h4><span class="epi-sec-sum">${esc(this.secSummary('delivery'))}</span></summary>
                <label>当前剧情日期（只对这个聊天）<div class="epi-row"><input class="text_pole" data-chat="storyDate" value="${esc(storyDate)}" placeholder="如 1889-06-08" ${this.hooks.hasChat() ? '' : 'disabled'}><button class="menu_button" data-act="date-now" ${this.hooks.hasChat() ? '' : 'disabled'}>让 AI 推算</button></div></label>
                ${chk('delivery.autoDate', '自动推算剧情日期', '有在途的信时，每隔几层让 AI 根据最近的对话推算故事里现在是哪天。日期只会往后走。')}
                <label>每隔几层推算一次<input class="text_pole epi-num" type="number" min="1" max="100" data-s="delivery.dateEvery" value="${esc(s.delivery.dateEvery)}"></label>
                ${chk('delivery.autoSwitch', '信到了就自动切过去看收信反应（不勾的话，先在右下角提醒）')}
                <p class="epi-muted">寄信时可以选“按剧情日期送达”“按聊天楼层送达”或“立即送达”。在途的信，收信人在送到之前不会知道内容。</p>
            </details>



            <details class="epi-sec-card ${injOff ? 'epi-sec-off' : ''}" data-sec="set-inject" ${this.secOpen('set-inject')}>
                <summary><h4>📤 注入给 AI</h4><span class="epi-sec-sum">${esc(this.secSummary('inject'))}</span></summary>
                ${injOff ? '<p class="epi-warn epi-off-note">⛔ 「总开关」里关掉了给 AI 注入内容，这一组暂时不起作用。</p>' : ''}
                <p class="epi-muted">${s.enabled === false ? '⚠ 「总开关」里关掉了注入，下面的设置暂时不起作用。' : '注入总开关在最上面的「总开关」里。'}</p>
                ${ex ? `
                <label>视角角色<select class="text_pole" data-s="viewpointMode">
                    <option value="auto" ${s.viewpointMode === 'auto' ? 'selected' : ''}>跟随当前发言的角色</option>
                    <option value="manual" ${s.viewpointMode === 'manual' ? 'selected' : ''}>手动指定</option>
                    <option value="omniscient" ${s.viewpointMode === 'omniscient' ? 'selected' : ''}>全知（不过滤，调试用）</option>
                </select></label>
                ${s.viewpointMode === 'manual' ? `<label>手动指定的角色<input class="text_pole" data-s="manualViewpoint" value="${esc(s.manualViewpoint)}"></label>` : ''}
                <div class="epi-grid2">
                    <label>扫描最近几条消息<input type="number" min="1" max="20" class="text_pole" data-s="scanDepth" value="${esc(s.scanDepth)}"></label>
                    <label>最多注入几段<input type="number" min="1" max="20" class="text_pole" data-s="maxSegments" value="${esc(s.maxSegments)}"></label>
                    <label>每封信最多几段<input type="number" min="1" max="20" class="text_pole" data-s="maxPerLetter" value="${esc(s.maxPerLetter)}"></label>
                    <label>注入字数上限<input type="number" min="200" max="20000" step="100" class="text_pole" data-s="maxChars" value="${esc(s.maxChars)}"></label>
                    <label>注入位置<select class="text_pole" data-s="position">
                        <option value="1" ${String(s.position) === '1' ? 'selected' : ''}>聊天记录中（按深度）</option>
                        <option value="0" ${String(s.position) === '0' ? 'selected' : ''}>系统提示词之后</option>
                        <option value="2" ${String(s.position) === '2' ? 'selected' : ''}>系统提示词之前</option>
                    </select></label>
                    <label>深度<input type="number" min="0" max="100" class="text_pole" data-s="depth" value="${esc(s.depth)}"></label>
                </div>` : '<p class="epi-muted">简单模式只认暗号。按“谁读过、谁知道”自动注入相关段落的功能在高级模式里。</p>'}
            </details>

            <details class="epi-sec-card" data-sec="set-archive" ${this.secOpen('set-archive')}>
                <summary><h4>💾 档案与备份</h4><span class="epi-sec-sum">${esc(this.secSummary('archive'))}</span></summary>
                <p class="epi-muted">${esc(this.store.statusText())}</p>
                <h5>一键备份到电脑</h5>
                <div class="epi-row">
                    <button class="menu_button" data-act="bk-all" title="全部角色卡的信件、纸条、读后记忆，加上书信簿的所有设置，存成一个文件">📦 备份全部（信件 + 设置）</button>
                    <button class="menu_button" data-act="bk-archive" title="只要信件档案（全部角色卡）">只备份信件</button>
                    <button class="menu_button" data-act="bk-settings" title="只要设置：外观偏好、纸条叫法、自己存的纸条样子、AI 接口、记忆规则……">只备份设置</button>
                </div>
                <label class="checkbox_label" title="自定义 API 的密钥。备份文件要发给别人的话别勾。"><input type="checkbox" id="epi-bk-key" ${this.bkKey ? 'checked' : ''}> 设置备份里带上 API 密钥</label>
                <div class="epi-row">
                    <button class="menu_button" data-act="import-file">📂 从备份文件恢复…</button>
                    <input type="file" id="epi-import-file" accept=".json,application/json" hidden>
                    <span class="epi-muted">选了文件先看里面有什么，再决定恢复哪几样。以前“导出档案”的文件也能读。</span>
                </div>
                ${this.restorePanelHtml()}
                <h5>自动备份</h5>
                <label>每天第一次打开酒馆时备份一份，保留最近<select class="text_pole" data-s="backup.keep">
                    ${[[0, '不自动备份'], [3, '3 份'], [7, '7 份（默认）'], [14, '14 份'], [30, '30 份']].map(([v, t]) => `<option value="${v}" ${Number(s.backup?.keep ?? 7) === v ? 'selected' : ''}>${t}</option>`).join('')}
                </select></label>
                <div class="epi-row"><button class="menu_button" data-act="backup-now">💾 立即备份</button><span class="epi-muted">手动备份不会被自动清掉。备份存在酒馆的 user/files 文件夹里。</span></div>
                ${this.backupListHtml()}
            </details>
            </div>`;
    }

    // 选了备份文件以后：就地显示里面有什么、勾选要恢复的
    restorePanelHtml() {
        const r = this.restorePending;
        const undo = this.hooks.canUndoSettings?.() ? '<div class="epi-row"><button class="menu_button epi-mini" data-act="bk-undo-settings">↩ 撤销刚才恢复的设置</button></div>' : '';
        if (!r) return undo;
        const when = r.exportedAt ? new Date(r.exportedAt).toLocaleString() : '';
        const cur = Object.values(this.store.archive.letters || {}).filter(l => l.status !== 'draft').length;
        return `<div class="epi-restore">
            <div><b>${esc(r.fileName || '备份文件')}</b>${when ? ` <span class="epi-muted">· ${esc(when)} 备份${r.version ? ` · v${esc(r.version)}` : ''}</span>` : ''}</div>
            ${r.archive ? `<label class="checkbox_label"><input type="checkbox" id="epi-rs-archive" checked> <span>恢复信件：${r.letters} 封（会<b>替换</b>现在的全部信件，现在有 ${cur} 封；替换前会自动存一份“恢复前的快照”，在下面的备份列表里能找回）</span></label>` : '<div class="epi-muted">这个文件里没有信件。</div>'}
            ${r.settings ? `<label class="checkbox_label"><input type="checkbox" id="epi-rs-settings" checked> <span>恢复设置${r.hasKey ? '（带着 API 密钥）' : '（没带 API 密钥，会保留你现在填的）'}</span></label>` : '<div class="epi-muted">这个文件里没有设置。</div>'}
            <div class="epi-row">
                <button class="menu_button" data-act="bk-restore">恢复</button>
                <button class="menu_button" data-act="bk-cancel">取消</button>
            </div>
        </div>${undo}`;
    }

    showRestore(pack) {
        if (!pack) return;
        this.restorePending = pack;
        this.openSections.add('set-archive');
        if (this.tab !== 'settings') this.show('settings'); else this.rerenderKeepScroll();
    }

    backupListHtml() {
        const list = this.hooks.getBackups?.() || [];
        if (!list.length) return '<p class="epi-muted">还没有备份。</p>';
        const kind = b => (b.note ? `<span class="epi-chip">${esc(b.note)}</span>` : b.manual ? '<span class="epi-chip">手动</span>' : '<span class="epi-chip">自动</span>');
        return `<div class="epi-backups">${list.map(b => `<div class="epi-backup">
            <span><b>${esc(b.date)}</b> ${esc(new Date(b.at).toLocaleTimeString?.() || '')} ${kind(b)} <span class="epi-muted">${b.letters} 封信</span></span>
            <span class="epi-backup-acts">
                <button class="menu_button epi-mini" data-act="backup-download" data-name="${esc(b.name)}">下载</button>
                <button class="menu_button epi-mini" data-act="backup-restore" data-name="${esc(b.name)}" data-letters="${b.letters}">恢复</button>
                <button class="menu_button epi-mini" data-act="backup-delete" data-name="${esc(b.name)}">删</button>
            </span></div>`).join('')}</div>`;
    }

    // 设置页分组：默认展开最常用的两组；之后记住你开合过的
    secOpen(key) {
        if (!this.secInit) {
            this.secInit = true;
            for (const k of ['set-code', 'set-memory']) this.openSections.add(k);
        }
        return this.openSections.has(key) ? 'open' : '';
    }

    secSummary(k) {
        const s = this.hooks.getSettings();
        const on = v => (v ? '开' : '关');
        switch (k) {
            case 'code': return s.codeMode === 'inject' ? '生成时注入' : '接在你的消息后面（折叠）';
            case 'memory': return s.memory?.when === 'off' ? '不自动整理' : `${s.memory?.when === 'every' ? '每次读都整理' : '第一次读时整理'}${s.memory?.worldbook === false ? '' : ' · 写进世界书'}`;
            case 'letters': return `给你的信先藏起来：${on(s.sealIncoming)} · 认纸条：${on(s.noteDetect !== false)} · AI 填信头：${on(s.autoFill)}`;
            case 'api': return API_MODES[s.api?.mode] || '';
            case 'delivery': return this.hooks.getStoryDate() ? `剧情日期 ${this.hooks.getStoryDate()}` : '';
            case 'display': return `字号 ${Math.round(this.editZoom() * 100)}% · 动画：${on(s.animations)}`;
            case 'inject': return on(s.enabled);
            case 'archive': {
                const b = this.hooks.getBackups?.() || [];
                return s.backup?.keep > 0 ? `每天自动备份，保留 ${s.backup.keep} 份${b[0] ? ` · 最近 ${b[0].date}` : ''}` : '自动备份：关';
            }
            default: return '';
        }
    }

    getS(path) {
        return path.split('.').reduce((o, k) => (o == null ? o : o[k]), this.hooks.getSettings());
    }

    setS(path, value) {
        const keys = path.split('.');
        let o = this.hooks.getSettings();
        for (const k of keys.slice(0, -1)) o = o[k];
        o[keys[keys.length - 1]] = value;
        this.hooks.saveSettings();
    }

    // ================= 套语（专家模式） =================

    renderPresets() {
        const custom = this.archive.presets.map((p, i) => `
            <tr><td>${esc(p.text)}</td><td>${esc(POSITIONS[p.position] || '')}</td><td>${esc(LANGS[p.lang] || p.lang)}</td><td>${esc(p.era || '')}</td><td>${esc(p.note || '')}</td>
            <td><button class="menu_button" data-act="preset-del" data-i="${i}">✕</button></td></tr>`).join('');
        const builtin = allPresets({ presets: [] }).map(p => `
            <tr><td>${esc(p.text)}</td><td>${esc(POSITIONS[p.position])}</td><td>${esc(LANGS[p.lang])}</td><td>${esc(p.era)}</td><td>${esc([p.formality, p.relation, p.note].filter(Boolean).join(' · '))}</td><td></td></tr>`).join('');
        return `
            <h4>添加自己的套语</h4>
            <div class="epi-grid3">
                <label>内容<input class="text_pole" id="epi-np-text" placeholder="如：见信好"></label>
                <label>位置<select class="text_pole" id="epi-np-pos">${options(POSITIONS, 'opening')}</select></label>
                <label>语言<select class="text_pole" id="epi-np-lang">${options(LANGS, 'zh')}</select></label>
                <label>时代<input class="text_pole" id="epi-np-era" placeholder="民国"></label>
                <label>备注<input class="text_pole" id="epi-np-note" placeholder="适合对象、语气"></label>
                <label>&nbsp;<button class="menu_button" data-act="preset-add">＋ 添加</button></label>
            </div>
            <h4>我的套语</h4>
            <div class="epi-table-wrap"><table class="epi-table"><thead><tr><th>内容</th><th>位置</th><th>语言</th><th>时代</th><th>备注</th><th></th></tr></thead><tbody>${custom || '<tr><td colspan="6" class="epi-muted">还没有</td></tr>'}</tbody></table></div>
            <h4>内置套语</h4>
            <div class="epi-table-wrap"><table class="epi-table"><thead><tr><th>内容</th><th>位置</th><th>语言</th><th>时代</th><th>说明</th><th></th></tr></thead><tbody>${builtin}</tbody></table></div>`;
    }

    // ================= 注入预览（专家模式） =================

    renderPreview() {
        let p;
        try { p = this.hooks.runPreview(); } catch (e) { return `<div class="epi-empty">无法预览：${esc(e.message || e)}</div>`; }
        const { viewer, storyDate, result, enabled, texts, reaction } = p;
        const segLabel = (lid, sid) => `${lid} §${segmentPosition(this.archive.letters[lid], sid)}`;
        const sel = result.selected.map(s => `<li><b>${esc(segLabel(s.letterId, s.segId))}</b>　${s.level === 'full' ? '原文' : '大意'}　<span class="epi-muted">命中：${esc(s.hits.join('、'))}（分数 ${s.score.toFixed(2)}）</span></li>`).join('');
        const blocked = result.blocked.map(b => `<li><b>${esc(segLabel(b.letterId, b.segId))}</b>　${esc(b.reason)}　<span class="epi-muted">命中：${esc(b.hits.join('、'))}</span></li>`).join('');
        const dropped = result.dropped.map(b => `<li><b>${esc(segLabel(b.letterId, b.segId))}</b>　${esc(b.dropped)}</li>`).join('');
        return `
            <div class="epi-toolbar"><button class="menu_button" data-act="preview-refresh">↻ 刷新</button>
                <span>${enabled ? '注入已开启' : '⚠ 注入已关闭（在扩展设置里开启）'}</span></div>
            <p>视角角色：<b>${esc(viewer || '全知（不过滤权限）')}</b>　剧情日期：<b>${esc(storyDate || '未设置')}</b>　扫描了最近 ${texts.length} 条消息</p>
            ${reaction ? `<h4>收信反应引导（下一次回复生效）</h4><pre class="epi-pre">${esc(reaction)}</pre>` : ''}
            <h4>会注入的段落</h4><ul>${sel || '<li class="epi-muted">没有</li>'}</ul>
            ${result.existsOnly.length ? `<h4>只提“知道存在”的信</h4><ul>${result.existsOnly.map(id => `<li>${esc(id)}</li>`).join('')}</ul>` : ''}
            <h4>命中了但被挡住的</h4><ul>${blocked || '<li class="epi-muted">没有</li>'}</ul>
            ${dropped ? `<h4>因预算没放进去的</h4><ul>${dropped}</ul>` : ''}
            <h4>实际注入文本（约 ${result.chars} 字）</h4>
            <pre class="epi-pre">${esc(result.text || '（空）')}</pre>`;
    }

    // ================= 阅读视图 =================

    // 打开阅读视图。寄给“我”（用户人设）的信，第一次打开时先播放拆信动画
    async openReaderWithAnim(id, { force = false } = {}) {
        const l = this.archive.letters[id];
        if (!l) return;
        const toMe = l.recipients.some(r => this.isMe(r));
        // 还在路上的信，收信人看不到
        if (toMe && l.delivery?.status === 'transit' && !force) {
            this.openReader(id);
            return;
        }
        if (toMe && l.delivery?.status === 'arrived') {
            l.delivery.status = 'viewed';
            this.store.save();
            this.renderPostbox();
        }
        if (toMe && (!l.openedAt || force) && l.status === 'sent' && this.hooks.getSettings().animations) {
            this.root.classList.add('epi-hidden');
            await playOpen(l, { render: this.renderOpts(l) });
            this.root.classList.remove('epi-hidden');
        }
        if (toMe && !l.openedAt) { l.openedAt = new Date().toISOString(); this.store.save(); }
        this.openReader(id);
    }

    // 预览正在写的信：不保存，按阅读页的样子渲染（手写随机感、花体、随信附上都有），还可以回放动画
    previewLetter() {
        const d = this.draft;
        if (!d) return null;
        const l = normalizeLetter(clone(d), d.id || '（预览）');
        l.enclosures = (l.enclosures || []).filter(e => e.name || e.letterRef);
        return l;
    }

    openPreview() {
        const l = this.previewLetter();
        if (!l) return;
        if (!l.body.trim()) { toastr?.info('信还是空的，先写几句再预览'); return; }
        this.openReader(null, l);
    }

    async playPreviewAnim(kind) {
        const l = this.previewLetter();
        if (!l) return;
        const wrap = this.root.querySelector('.epi-reader-wrap');
        this.root.classList.add('epi-hidden');
        try {
            if (kind === 'seal') await playSeal(l, { flyOut: true, render: this.renderOpts(l) });
            else await playOpen(l, { render: this.renderOpts(l) });
        } finally {
            this.root.classList.remove('epi-hidden');
            wrap?.classList.remove('epi-hidden');
        }
    }

    openReader(id, preview = null) {
        const l = preview || this.archive.letters[id];
        if (!l) return;
        const wrap = this.root.querySelector('.epi-reader-wrap');
        const a = l.appearance || {};
        // 正文第一行已经写了地点日期，就不再在信头重复
        const hasDateline = analyze(l.body)[0]?.lines[0]?.role === 'dateline';
        const place = hasDateline ? '' : formatDateLine(scriptLang(l.language) === 'zh' ? 'zh' : guessLang(l.language), l.placeFrom, l.writtenAt);
        const attach = l.enclosures?.length ? `<div class="epi-paper-note epi-enc-read"><b>📎 随信附上</b>${l.enclosures.map(e => {
            const target = e.kind === 'letter' && e.letterRef ? (this.archive.letters[e.letterRef] || null) : null;
            return `<div>${target ? `<a href="#" data-act="read" data-id="${esc(target.id)}">${esc(enclosureText(e, { archive: this.archive }))}</a>` : esc(enclosureText(e, { archive: this.archive }))}</div>`;
        }).join('')}</div>` : '';
        const showSign = l.signature && !l.body.trim().endsWith(l.signature.trim());
        const orig = l.inReplyTo ? this.archive.letters[l.inReplyTo] : null;
        const replies = preview ? [] : Object.values(this.archive.letters).filter(x => x.inReplyTo === l.id);
        const recipient = l.recipients[0];
        wrap.innerHTML = `
            <div class="epi-reader">
                <div class="epi-reader-bar">
                    <span><b>${esc(l.author)}</b> → ${esc(l.recipients.join('、'))}
                        ${l.status !== 'sent' ? `<span class="epi-chip">${esc(STATUSES[l.status])}</span>` : ''}
                        ${l.authenticity !== 'original' ? `<span class="epi-chip">${esc(AUTHENTICITY[l.authenticity])}</span>` : ''}
                        ${!l.shell && this.pages(l).units ? (preview ? `<span class="epi-chip epi-pages-chip">${esc(pagesText(this.pages(l), { note: isNote(l) }))}</span>` : `<button class="epi-chip epi-pages-chip epi-pages-btn" data-act="paper-toggle" data-id="${esc(l.id)}" title="点一下改纸张：多大的纸、一面写多少字 / 词、正反面">${esc(pagesText(this.pages(l), { note: isNote(l) }))} ✎</button>`) : ''}</span>
                    <span class="epi-reader-actions">
                        ${preview ? `<span class="epi-chip">👁 预览 · 还没保存</span>
                        ${isNote(l) ? '' : `<button class="menu_button" data-act="preview-seal" title="回放寄信时的封缄动画：信纸折好装进信封、封口、飞走">▶ 封缄动画</button>
                        <button class="menu_button" data-act="preview-open" title="回放收信时的拆信动画">▶ 拆信动画</button>`}
                        <button class="menu_button epi-primary" data-act="reader-close">继续写</button>` : `
                        ${l.code ? `<button class="menu_button epi-code" data-act="copy-code" data-code="${esc(l.code)}" title="在聊天里写上这个暗号，那一轮 AI 就会读到这封信。点一下复制">暗号 ${esc(l.code)}</button>` : ''}
                        <button class="menu_button" data-act="copy-text" data-id="${esc(l.id)}" title="把信的正文复制下来（不带加粗、划掉这些记号）">📋 复制全文</button>
                        <button class="menu_button" data-act="export-one" data-id="${esc(l.id)}" data-format="md" title="导出成 Markdown 文件（.md，保留格式）。附带哪些信息跟信件列表里「⬇ 导出」的勾选一样">⬇ .md</button>
                        <button class="menu_button" data-act="export-one" data-id="${esc(l.id)}" data-format="txt" title="导出成纯文本文件（.txt）">⬇ .txt</button>
                        <button class="menu_button" data-act="user-reply" data-id="${esc(l.id)}" title="以 ${esc(recipient || '收件人')} 的身份写回信">✎ 回复这封信</button>
                        ${recipient ? `<button class="menu_button" data-act="reply-open-for" data-id="${esc(l.id)}">↩ 让 ${esc(recipient)} 回信</button>` : ''}
                        ${scriptLang(l.language) === 'lat' ? `<button class="menu_button" data-act="reader-translate" data-id="${esc(l.id)}" title="用 AI 翻译成中文看（只是给你看，不改原信）">🌐 中文译文</button>` : ''}
                        <button class="menu_button" data-act="edit" data-id="${esc(l.id)}">编辑</button>
                        <button class="menu_button" data-act="reader-close">关闭</button>`}
                    </span>
                </div>
                ${!preview && this.paperOpen === l.id ? this.paperPanelHtml(l) : ''}
                ${orig ? `<div class="epi-reader-link">↩ 这是对 <a href="#" data-act="read" data-id="${esc(orig.id)}">${esc(orig.author)} ${esc(orig.writtenAt)} 来信</a> 的回复</div>` : ''}
                ${preview ? '' : this.whereHtml(l)}
                ${isNote(l) && l.appearance.noteStyle === 'custom' && noteLook(l) ? `<div class="epi-note-look">🗒 ${esc(noteLook(l))}</div>` : ''}
                ${l.envNote && !isNote(l) ? `<div class="epi-envnote-read" title="写在信封正面，拆信之前就看得到"><span class="epi-envnote-k">✉ 信封上写着</span><span class="epi-envnote-text ${esc(handClasses(l))}" style="${esc(paperStyle(l))}">${esc(l.envNote)}</span></div>` : ''}
                <div class="${esc(paperClasses(l))} epi-paper-read" style="${esc(paperStyle(l))}">${paperLayer(l, hashSeed(l.id + l.author))}
                    ${place ? `<div class="epi-paper-place">${esc(place)}</div>` : ''}
                    <div class="epi-paper-body">${l.shell ? '<p class="epi-muted">（这封信的正文还没写。点「编辑」写正文。）</p>' : renderBody(l.body, { ...this.renderOpts(l), pageBreaks: this.pageBreaksFor(l) })}</div>
                    ${showSign ? `<div class="epi-paper-sign">${esc(l.signature)}</div>` : ''}
                    ${attach}
                </div>
                <div class="epi-reader-translation" ${l.translations?.zh?.source === l.body ? '' : 'hidden'}>${l.translations?.zh?.source === l.body ? `<h4>中文译文</h4><div class="epi-tr-read">${esc(l.translations.zh.text)}</div>` : ''}</div>
                ${replies.length ? `<div class="epi-reader-link">回信：${replies.map(r => `<a href="#" data-act="read" data-id="${esc(r.id)}">${esc(r.author)} ${esc(r.writtenAt)}</a>`).join('　')}</div>` : ''}
                ${preview ? '' : this.memoryHtml(l)}
            </div>`;
        wrap.classList.remove('epi-hidden');
        wrap.scrollTop = 0;
    }

    closeReader() {
        this.root.querySelector('.epi-reader-wrap').classList.add('epi-hidden');
    }

    // 阅读页最上面：寄送状态、信在谁手里（分开记，各自改）
    whereHtml(l) {
        const hist = l.whereabouts?.history || [];
        return `<div class="epi-where">
            ${this.statusRows(l)}
            ${hist.length ? `<details class="epi-where-hist"><summary>之前在谁手里（${hist.length}）</summary>${hist.slice().reverse().map(h => `<div>${esc(whereText(h))}<span class="epi-muted">${h.date ? ` · ${esc(h.date)}` : ''}</span></div>`).join('')}</details>` : ''}
        </div>`;
    }

    whereFormHtml(id) {
        const l = this.archive.letters[id];
        if (!l) return '';
        const w = whereNow(l) || l.whereabouts?.suggest || {};
        const people = [...new Set([l.author, ...l.recipients, l.delivery?.via, ...this.archive.people.map(p => p.name), this.hooks.getUserName?.(), this.hooks.getCharName?.()].filter(Boolean))];
        return `<div class="epi-inline" data-id="${esc(id)}">
            <p class="epi-muted">只记信这张纸现在在哪：谁拿着、放在哪、是不是烧了丢了。寄出、送到、转交这些在“📮 寄送”里改，两边互不影响。信还在谁手里，谁就能拿出来重读；不在了只能凭记忆。</p>
            <label>状态<select class="text_pole" id="epi-where-state">${Object.entries(WHERE_STATES).map(([k, v]) => `<option value="${k}" ${(w.state || 'kept') === k ? 'selected' : ''}>${v.icon} ${esc(v.label)}</option>`).join('')}</select></label>
            <label>在谁手里<input class="text_pole" id="epi-where-holder" list="epi-where-people" value="${esc(w.holder || '')}" placeholder="比如：提奥"></label>
            <datalist id="epi-where-people">${people.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
            <label>放在哪（可不填）<input class="text_pole" id="epi-where-place" value="${esc(w.place || '')}" placeholder="比如：画廊办公室书桌左边的抽屉"></label>
            <label>备注（可不填）<input class="text_pole" id="epi-where-note" value="${esc(w.note || '')}" placeholder="比如：和另外四封放在一起"></label>
            <div class="epi-inline-actions">
                ${whereNow(l) ? '<button class="menu_button" data-act="where-clear" data-id="' + esc(id) + '">清空（改回“没记”）</button>' : ''}
                <button class="menu_button" data-act="inline-cancel">取消</button>
                <button class="menu_button epi-primary" data-act="where-save" data-id="${esc(id)}">保存</button>
            </div></div>`;
    }

    // 更新状态：先选范围（暗号那层 + 之后几层 / 最近几层 / 第几层到第几层 / 上次更新以后），再开始
    openStatusDialog({ where = 'timeline', letterIds = null, label = '' } = {}) {
        if (this.busy) return;
        if (!this.hooks.hasChat()) { toastr?.info('先打开读过这些信的那个聊天'); return; }
        if (!this.hooks.aiOn()) { toastr?.info('AI 接口在设置的「总开关」里关掉了'); return; }
        this.statusCtx = { where, letterIds, label };
        const sc = this.hooks.getStatusScope();
        const n = this.hooks.getFloor();
        const radio = (v, html) => `<label class="epi-st-opt"><input type="radio" name="epi-st-mode" value="${v}" ${sc.mode === v ? 'checked' : ''}> ${html}</label>`;
        this.openDialog(`
            <h3>🔄 更新状态${label ? `：${esc(label)}` : ''}</h3>
            <p class="epi-muted">让 AI 看一段剧情：信收到了没有（哪天、在哪）、谁读了、信放哪了（只给建议）。看哪些楼层：</p>
            <div class="epi-st-opts">
                ${radio('code', `暗号出现的那一层，以及之后 <input type="number" class="text_pole epi-num" id="epi-st-after" min="0" max="30" value="${esc(sc.after)}"> 层 <span class="epi-muted">（推荐。写了暗号的信才算；${letterIds ? '文件夹里没写过暗号的信，看引用了原句的那几层' : '没写过暗号的信不看'}）</span>`)}
                ${radio('recent', `最近 <input type="number" class="text_pole epi-num" id="epi-st-recent" min="1" max="300" value="${esc(sc.recent)}"> 层`)}
                ${radio('range', `第 <input type="number" class="text_pole epi-num" id="epi-st-from" min="0" max="${n - 1}" value="${esc(sc.from ?? Math.max(0, n - 20))}"> 层 到 第 <input type="number" class="text_pole epi-num" id="epi-st-to" min="0" max="${n - 1}" value="${esc(sc.to ?? n - 1)}"> 层 <span class="epi-muted">（楼层号就是消息右上角的 #数字）</span>`)}
                ${radio('since', `上次更新以后 <span class="epi-muted">（至少最近 10 层，最多 40 层）</span>`)}
            </div>
            <p class="epi-st-est" id="epi-st-est"></p>
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="status-run">开始更新</button>
            </div>`);
        this.updateStatusEstimate();
    }

    statusScopeFromDialog() {
        const q = sel => this.root.querySelector(sel);
        const num = (sel, d) => { const v = parseInt(q(sel)?.value, 10); return Number.isFinite(v) ? v : d; };
        return {
            mode: q('input[name="epi-st-mode"]:checked')?.value || 'code',
            after: num('#epi-st-after', 3),
            recent: num('#epi-st-recent', 20),
            from: num('#epi-st-from', null),
            to: num('#epi-st-to', null),
        };
    }

    updateStatusEstimate() {
        const el = this.root.querySelector('#epi-st-est');
        if (!el || !this.statusCtx) return;
        const sc = this.statusScopeFromDialog();
        const e = this.hooks.estimateStatus({ letterIds: this.statusCtx.letterIds, scope: sc });
        el.innerHTML = e.letters
            ? `会看 <b>${e.letters}</b> 封信、一共 <b>${e.floors}</b> 层${e.ranges?.length && e.ranges.length <= 6 ? `（${e.ranges.map(r => r.from === r.to ? `第 ${r.from} 层` : `第 ${r.from}–${r.to} 层`).join('、')}）` : ''}，调用约 <b>${e.calls}</b> 次 AI。有新读者时，整理读后反应每封信另算 1 次。`
            : `<span class="epi-warn">${sc.mode === 'code' ? '这个聊天里还没写过这些信的暗号。换成“最近几层”或“第几层到第几层”试试。' : '这段剧情里没提到档案里的信。'}</span>`;
        const btn = this.root.querySelector('[data-act="status-run"]');
        if (btn) btn.disabled = !e.letters;
    }

    async runStatusUpdate(btn) {
        if (this.busy || !this.statusCtx) return;
        const { where, letterIds } = this.statusCtx;
        const scope = this.statusScopeFromDialog();
        this.busy = true;
        btn.disabled = true; btn.textContent = '更新中…';
        let html;
        try {
            const r = await this.hooks.refreshStatuses({ letterIds, scope, onStep: t => { btn.textContent = `${t}…`; } });
            const what = `看了 ${r.checked} 封信，第 ${r.from}–${r.end} 层范围内，调用 ${r.calls} 次`;
            html = r.changes?.length
                ? `<b>更新了 ${r.changes.length} 处</b>（${what}）<ul>${r.changes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>`
                : `<span class="epi-muted">没有变化（${what}）。</span>`;
        } catch (err) {
            html = `<span class="epi-warn">更新失败：${esc(err?.message || err)}</span>`;
        } finally { this.busy = false; }
        this.closeDialog();
        if (where === 'list') { this.listResult = html; this.show('list'); } else { this.tlResult = html; this.show('timeline'); }
    }

    eventFormHtml(id) {
        const l = this.archive.letters[id];
        if (!l) return '';
        const names = [...new Set([l.author, ...l.recipients, l.delivery?.via, ...this.nameOptions()].filter(Boolean))];
        const types = { written: '写好了信', sent: '寄出', received: '收到', read: '读了', forwarded: '转交', kept: '收起来', mentioned: '提到' };
        return `<div class="epi-inline" data-id="${esc(id)}">
            <div class="epi-grid2">
                <label>发生了什么<select class="text_pole" id="epi-ev-type">${options(types, 'received')}</select></label>
                <label>谁<input class="text_pole" id="epi-ev-who" list="epi-ev-names" value="${esc(l.recipients[0] || '')}"></label>
                <label>交给 / 寄给谁（寄出、转交时）<input class="text_pole" id="epi-ev-to" list="epi-ev-names"></label>
                <label>哪天（可不填）<input class="text_pole" id="epi-ev-date" value="${esc(this.hooks.getStoryDate() || '')}" placeholder="1890-07-02"></label>
                <label>在哪（可不填）<input class="text_pole" id="epi-ev-place"></label>
                <label>备注（可不填）<input class="text_pole" id="epi-ev-note"></label>
            </div>
            <datalist id="epi-ev-names">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
            <p class="epi-muted">记“寄出”“收到”“转交”时，上面的「📮 寄送」会一起改；不对的话可以再点「改」。</p>
            <div class="epi-inline-actions">
                <button class="menu_button" data-act="inline-cancel">取消</button>
                <button class="menu_button epi-primary" data-act="ev-save" data-id="${esc(id)}">记下</button>
            </div></div>`;
    }

    deliveryFormHtml(id) {
        const l = this.archive.letters[id];
        if (!l) return '';
        const d = l.delivery || {};
        const st = deliveryState(l);
        const people = [...new Set([...l.recipients, d.via, ...this.archive.people.map(p => p.name)].filter(Boolean))];
        return `<div class="epi-inline" data-id="${esc(id)}">
            <p class="epi-muted">只记寄送：写好没寄、寄出在路上、在转交人那里、已经送到。信送到以后被谁拿着、放哪，在“📍 信在谁手里”里另外改。</p>
            <label>状态<select class="text_pole" id="epi-dv-state">${Object.entries(DELIVERY_STATES).map(([k, v]) => `<option value="${k}" ${st === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
            <div class="epi-grid2">
                <label>托谁转交（不经人转交就空着）<input class="text_pole" id="epi-dv-via" list="epi-dv-people" value="${esc(d.via || '')}" placeholder="比如：提奥"></label>
                <label>送到谁手里<input class="text_pole" id="epi-dv-reader" list="epi-dv-people" value="${esc(d.reader || l.recipients[0] || '')}"></label>
                <label>预计哪天到（在路上时）<input class="text_pole" id="epi-dv-eta" value="${esc(d.eta || '')}" placeholder="1890-07-02"></label>
                <label>哪天送到（已送到 / 到转交人那里时）<input class="text_pole" id="epi-dv-arrived" value="${esc(d.arrivedAt || d.viaArrivedAt || '')}" placeholder="1890-07-02"></label>
                <label>在哪收到<input class="text_pole" id="epi-dv-place" value="${esc(l.placeTo || '')}" placeholder="比如：奥维尔"></label>
            </div>
            <datalist id="epi-dv-people">${people.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
            <div class="epi-inline-actions">
                <button class="menu_button" data-act="inline-cancel">取消</button>
                <button class="menu_button epi-primary" data-act="delivery-save" data-id="${esc(id)}">保存</button>
            </div></div>`;
    }

    // 改寄送 / 改信在谁手里 / 记一条经过：就地展开一个小表单，不弹窗
    toggleInline(id, kind) {
        const cur = this.inlineEdit;
        this.inlineEdit = cur && cur.id === id && cur.kind === kind ? null : { id, kind };
        this.rerenderHere(id);
    }

    rerenderHere(id) {
        const wrap = this.root.querySelector('.epi-reader-wrap');
        const readerOpen = !wrap.classList.contains('epi-hidden');
        // 阅读页底下的列表 / 时间线也一起更新
        if (this.tab !== 'edit') this.rerenderKeepScroll();
        if (readerOpen) { const y = wrap.scrollTop; this.openReader(id); wrap.scrollTop = y; }
    }

    inlineFor(l, kind) {
        const e = this.inlineEdit;
        if (!e || e.id !== l.id || e.kind !== kind) return '';
        return kind === 'dv' ? this.deliveryFormHtml(l.id) : kind === 'where' ? this.whereFormHtml(l.id) : this.eventFormHtml(l.id);
    }

    // 设置：新记忆写进哪本世界书（每个聊天各自设）
    wiTargetHtml() {
        if (!this.hooks.hasChat?.()) return '';
        const cur = this.hooks.getWiTarget?.() || '';
        const chatBook = this.hooks.getChatBook?.() || '';
        const names = this.hooks.worldNames?.() || [];
        return `<div class="epi-wi-target">
            <label>新记忆写进哪本世界书（这个聊天）
                <input class="text_pole" id="epi-wi-target" list="epi-wi-names" value="${esc(cur)}" placeholder="空着 = 聊天绑定的那本${chatBook ? `「${esc(chatBook)}」` : ''}">
                <datalist id="epi-wi-names">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
            </label>
            <button class="menu_button epi-mini" data-act="wi-target-save">改用这本</button>
            ${cur ? '<button class="menu_button epi-mini" data-act="wi-target-clear">改回聊天绑定的</button>' : ''}
            <div class="epi-muted">以前的记忆<b>留在原来那本里</b>照常更新，不搬家；只有新整理的记忆写进新的这本。填一本没有的名字会自动新建。注意：新的这本要在酒馆的世界书设置里打开（全局选中，或绑定到角色卡），AI 才看得到；原来那本也要一直开着。</div>
        </div>`;
    }

    // 阅读页底部：谁读过这封信、记得什么（会写进世界书）
    memoryHtml(l) {
        const mems = l.memories || [];
        const book = this.hooks.getMemoryBook?.() || '';
        const wb = this.hooks.getSettings().memory?.worldbook !== false;
        return `<div class="epi-memories" data-id="${esc(l.id)}">
            <h4>🧠 读过的人记得什么</h4>
            <p class="epi-muted epi-mem-hint">角色读完这封信，书信簿会让 AI 整理一段“TA 记得什么”：信里 TA 在意的地方、记住的几句原话、想到了什么、读完做了什么。${wb ? `这些记忆写进这个聊天的世界书${book ? `「${esc(book)}」` : '（第一次写的时候自动建一本）'}，以后剧情里提到 ${esc(l.author || '写信人')} 的信${l.code ? `或 ${esc(l.code)}` : ''}，角色就会想起来。` : '（设置里关掉了“写进世界书”，现在只存在书信簿里。）'}需要逐字读全文时，还是用暗号。</p>
            ${mems.length ? mems.map(m => `<div class="epi-mem">
                <div class="epi-mem-head"><b>${esc(m.person)}</b>
                    ${m.auto === false ? '<span class="epi-chip">手改过</span>' : ''}
                    ${m.wiBook ? `<span class="epi-chip" title="世界书「${esc(m.wiBook)}」里的第 ${esc(m.wiUid)} 条">📖 已进世界书</span>` : ''}
                    <span class="epi-mem-acts">
                        <button class="menu_button epi-mini" data-act="mem-edit" data-id="${esc(l.id)}" data-person="${esc(m.person)}">改</button>
                        <button class="menu_button epi-mini" data-act="mem-del" data-id="${esc(l.id)}" data-person="${esc(m.person)}">删</button>
                    </span></div>
                <div class="epi-mem-text">${esc(m.text)}</div>
                ${this.memMetaHtml(l, m)}
            </div>`).join('') : '<p class="epi-muted">还没有。角色在剧情里读过这封信以后会自动整理；也可以点下面的按钮。</p>'}
            <div class="epi-mem-bar">
                <button class="menu_button" data-act="mem-recent" data-id="${esc(l.id)}" title="把最近几层剧情交给 AI，看谁读了这封信、记住了什么">🧠 从最近的剧情整理</button>
                <button class="menu_button" data-act="mem-past" data-id="${esc(l.id)}" title="在这个聊天以前的楼层里找读过这封信的地方">📜 从过去的楼层找</button>
                <button class="menu_button" data-act="mem-add" data-id="${esc(l.id)}">＋ 自己写一段</button>
            </div>
            <label class="epi-mem-keys">想起这封信的额外关键词（逗号分开，可不填）
                <span class="epi-row"><input type="text" class="text_pole" id="epi-recall-keys" value="${esc((l.recallKeys || []).join('，'))}" placeholder="比如：七月的信，那笔钱，蒙马特的画室">
                <button class="menu_button epi-mini" data-act="recall-save" data-id="${esc(l.id)}">保存</button></span>
            </label>
        </div>`;
    }

    // 一段记忆下面：分量（可改）+ 新知道的事（可删）
    memMetaHtml(l, m, { compact = false } = {}) {
        const learned = m.learned || [];
        const w = compact ? (m.weight ? `<span class="epi-mem-w w${m.weight}" title="这封信在 ${esc(m.person)} 心里的分量">${'●'.repeat(m.weight)}${'○'.repeat(3 - m.weight)} ${esc(WEIGHT_LABELS[m.weight])}</span>` : '')
            : `<label class="epi-mem-w-sel" title="这封信在 ${esc(m.person)} 心里的分量：决定 TA 记得多清楚。AI 会按信的内容和 TA 的反应判断，你可以改">分量 <select class="text_pole" data-act="mem-weight" data-id="${esc(l.id)}" data-mi="${(l.memories || []).indexOf(m)}"><option value="">没定</option>${Object.entries(WEIGHT_LABELS).map(([k, v]) => `<option value="${k}" ${Number(k) === m.weight ? 'selected' : ''}>${'●'.repeat(k)}${'○'.repeat(3 - k)} ${esc(v)}</option>`).join('')}</select></label>`;
        const facts = learned.length ? `<div class="epi-mem-learned"><div class="epi-mem-learned-h">🔍 ${esc(m.person)} 从信里新知道了</div>${learned.map((f, i) => `<div class="epi-mem-fact"><span class="epi-chip">${esc(f.kind || '其他')}</span>${f.about && f.about !== l.author ? `<b>${esc(f.about)}</b>：` : ''}${esc(f.fact)}${compact ? '' : `<a href="#" class="epi-mem-fact-x" data-act="mem-fact-del" data-id="${esc(l.id)}" data-mi="${(l.memories || []).indexOf(m)}" data-i="${i}" title="删掉这一条">✕</a>`}</div>`).join('')}</div>` : '';
        return w || facts ? `<div class="epi-mem-meta">${w}${facts}</div>` : '';
    }

    // 过去的楼层：列出可能读过这封信的地方，勾选后整理
    openPastDialog(id) {
        const l = this.archive.letters[id];
        if (!l) return;
        if (!this.hooks.hasChat()) { toastr?.info('先打开读过这封信的那个聊天'); return; }
        const scenes = this.hooks.findPastScenes(id);
        const total = this.hooks.getChat().length;
        const label = r => ({ code: '用暗号读信', source: '信的原文在这层', quote: '引用了原句', mention: '提到了这封信' }[r] || r);
        this.openDialog(`
            <h3>📜 从过去的楼层找：${esc(l.author)} 写给 ${esc(l.recipients.join('、'))} 的信</h3>
            <p class="epi-muted">在这个聊天（共 ${total} 层）里找到下面这些地方可能有人读过、念过或提起这封信。勾上要整理的，每一段会调用一次 AI，从早到晚依次整理，后面的会补进前面的记忆。比较确定的已经勾好了。</p>
            <div class="epi-past-list">
                ${scenes.length ? scenes.map((sc, k) => `<label class="epi-past ${sc.strong ? '' : 'epi-weak'}">
                    <input type="checkbox" data-past="${k}" data-from="${sc.from}" data-to="${sc.to}" ${sc.strong ? 'checked' : ''}>
                    <span><b>第 ${sc.from}${sc.to !== sc.from ? `–${sc.to}` : ''} 层</b> ${sc.reasons.map(r => `<span class="epi-chip">${esc(label(r))}</span>`).join(' ')}
                    <br><span class="epi-muted">${esc(sc.snippet)}${sc.snippet.length >= 90 ? '…' : ''}</span></span>
                </label>`).join('') : '<p class="epi-muted">没找到。可能剧情里用的是别的叫法，可以在下面直接填楼层。</p>'}
            </div>
            <label>另外加一段（楼层号就是消息右上角的 #数字）
                <span class="epi-row">第 <input type="number" class="text_pole epi-num" id="epi-past-from" min="0" max="${total - 1}"> 层 到 第 <input type="number" class="text_pole epi-num" id="epi-past-to" min="0" max="${total - 1}"> 层</span>
            </label>
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="mem-past-run" data-id="${esc(id)}">整理选中的</button>
            </div>`);
    }

    async runPast(id) {
        const ranges = [...this.root.querySelectorAll('.epi-past-list input[type="checkbox"]:checked')].map(c => ({ from: Number(c.dataset.from), to: Number(c.dataset.to) }));
        const a = this.root.querySelector('#epi-past-from').value, b = this.root.querySelector('#epi-past-to').value;
        if (a !== '') {
            const from = parseInt(a, 10), to = b === '' ? from : parseInt(b, 10);
            if (to - from > 30) { toastr?.warning('一段最多 30 层，太长 AI 容易看漏，分几段填'); return; }
            ranges.push({ from: Math.min(from, to), to: Math.max(from, to) });
        }
        if (!ranges.length) { toastr?.info('还没选楼层'); return; }
        if (ranges.length > 12 && !confirm(`一共 ${ranges.length} 段，要调用 ${ranges.length} 次 AI。继续吗？`)) return;
        this.closeDialog();
        this.busy = true;
        const t = toastr?.info('', `🧠 整理中 0/${ranges.length}`, { timeOut: 0, extendedTimeOut: 0 });
        try {
            const got = await this.hooks.memoriesFromFloors(id, ranges, { onProgress: (k, n) => { const el = t?.[0]?.querySelector?.('.toast-title'); if (el) el.textContent = `🧠 整理中 ${k}/${n}`; } });
            if (!got.length) toastr?.info('这些楼层里没看到有人读这封信');
        } finally {
            this.busy = false;
            if (t && toastr?.clear) toastr.clear(t);
        }
        this.openReader(id);
    }

    // 设置页：整个聊天里用暗号读过、还没有记忆的信
    async backfillAll() {
        if (!this.hooks.hasChat()) { toastr?.info('先打开一个聊天'); return; }
        const list = this.hooks.codeReadsInChat();
        if (!list.length) { toastr?.info('这个聊天里没有用暗号读过、还没整理记忆的信'); return; }
        const n = list.reduce((x, i) => x + i.scenes.length, 0);
        const names = list.map(i => { const l = this.archive.letters[i.letterId]; return `${l.code} ${l.author}→${l.recipients.join('、')}`; }).join('\n');
        if (!confirm(`找到 ${list.length} 封信在过去的楼层里被读过：\n${names}\n\n一共要调用 ${n} 次 AI。开始整理吗？`)) return;
        let k = 0;
        for (const i of list) {
            k++;
            toastr?.info(`${k}/${list.length}`, '🧠 补记忆', { timeOut: 1500 });
            await this.hooks.memoriesFromFloors(i.letterId, i.scenes);
        }
    }

    openMemoryDialog(id, person = '') {
        const l = this.archive.letters[id];
        if (!l) return;
        const m = (l.memories || []).find(x => x.person === person);
        this.openDialog(`
            <h3>🧠 ${m ? `${esc(m.person)} 的记忆` : '写一段记忆'}</h3>
            <p class="epi-muted">${esc(l.author)} 写给 ${esc(l.recipients.join('、'))} 的信。用第三人称写这个人记得什么；信里的原话用「」括起来。改过的不会被之后自动整理覆盖。</p>
            ${m ? '' : '<label>谁的记忆<input type="text" class="text_pole" id="epi-mem-person" placeholder="比如：提奥"></label>'}
            <textarea class="text_pole" id="epi-mem-text" rows="9">${esc(m?.text || '')}</textarea>
            <div class="epi-dialog-actions">
                <button class="menu_button" data-act="dialog-close">取消</button>
                <button class="menu_button epi-primary" data-act="mem-save" data-id="${esc(id)}" data-person="${esc(person)}">保存</button>
            </div>`);
    }

    // ================= 对话框 =================

    openDialog(html, cls = '') {
        const wrap = this.root.querySelector('.epi-dialog-wrap');
        wrap.innerHTML = `<div class="epi-dialog ${cls}">${html}</div>`;
        wrap.classList.remove('epi-hidden');
    }

    closeDialog() {
        this.root.querySelector('.epi-dialog-wrap').classList.add('epi-hidden');
    }

    // ================= 事件处理 =================

    async onClick(e) {
        const tabBtn = e.target.closest('[data-tab]');
        if (tabBtn) { this.show(tabBtn.dataset.tab); return; }
        const el = e.target.closest('[data-act]');
        if (!el) {
            if (e.target === this.root) this.close();
            if (e.target.classList?.contains('epi-reader-wrap')) this.closeReader();
            if (e.target.classList?.contains('epi-dialog-wrap')) this.closeDialog();
            return;
        }
        if (el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
        if (el.tagName === 'A') e.preventDefault();
        const act = el.dataset.act;
        const id = el.dataset.id;
        switch (act) {
            case 'close': this.close(); break;
            case 'mode':
                this.hooks.setMode(el.dataset.mode);
                if (this.tab === 'edit' && this.draft) this.commitRaw(this.draft);
                this.rerenderKeepScroll();
                break;
            case 'ms-new':
                if (this.draftDirty && !confirm('当前这封信有未保存的修改，放弃修改、开一份新稿吗？')) break;
                this.startManuscript();
                break;
            case 'ms-import': {
                let inp = this.root.querySelector('#epi-ms-file');
                if (!inp) { inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.txt,text/plain'; inp.multiple = true; inp.hidden = true; inp.id = 'epi-ms-file'; this.root.appendChild(inp); }
                inp.value = '';
                inp.click();
                break;
            }
            case 'new':
                if (this.draftDirty && !confirm('当前这封信有未保存的修改，放弃修改、写一封新信吗？')) break;
                this.draft = null; this.draftDirty = false; this.nl = null;
                if (this.kindView() === 'note') { this.renderNewLetterChooser(); this.nl.kind = 'note'; }
                this.closeReader(); this.show('edit');
                break;
            case 'nl-author':
            case 'nl-rcpt': {
                this.nlSync();
                const n = el.dataset.name;
                if (act === 'nl-author') this.nl.author = n;
                else this.nl.recipients = this.nl.recipients.includes(n) ? this.nl.recipients.filter(x => x !== n) : [...this.nl.recipients, n];
                this.show('edit');
                break;
            }
            case 'nl-pair':
                this.nlSync();
                this.lastNew = { author: el.dataset.a, recipients: parseNames(el.dataset.r), folder: this.nl.folderTouched ? this.nl.folder : this.nl.baseFolder, kind: this.nl.kind };
                { const picked = !!this.nl.folderTouched; this.nl = null; this.startEdit(null, { ...this.lastNew, folderPicked: picked }); }
                break;
            case 'nl-go': {
                this.nlSync();
                if (!this.nl.author) { toastr?.info('选一下以谁的身份写'); break; }
                this.lastNew = { ...this.nl };
                const o = { ...this.nl, folderPicked: !!this.nl.folderTouched, folder: this.nl.folderTouched ? this.nl.folder : this.nl.baseFolder };
                this.nl = null;
                this.startEdit(null, o);
                break;
            }
            case 'nl-skip': { const k = this.nl?.kind; this.nl = null; this.startEdit(null, { kind: k }); break; }
            case 'know-person': this.knowPerson = el.dataset.name; this.rerenderKeepScroll(); break;
            case 'kind-view': { const v = el.dataset.kind; this.hooks.getSettings().listKind = v; this.hooks.saveSettings(); this.rerenderKeepScroll(); break; }
            case 'nl-kind': this.nlSync(); this.nl.kind = el.dataset.kind; this.rerenderKeepScroll(); break;
            case 'kind-set': {
                const d = this.draft;
                if (!d) break;
                this.commitRaw(d);
                d.kind = el.dataset.kind === 'note' ? 'note' : 'letter';
                // 还没存过、暗号是自动编的：换成对应的编号（【信N】↔【条N】）
                if (this.draftIsNew && d.code === this.autoCode) d.code = this.autoCode = this.autoCodeFor(d);
                this.setDirty();
                this.rerenderKeepScroll();
                this.fitPage();
                break;
            }
            case 'edit':
                if (this.draftDirty && this.draft?.id !== id && !confirm('当前这封信有未保存的修改，放弃修改吗？')) break;
                this.closeReader(); this.startEdit(id); break;
            case 'read': this.openReaderWithAnim(id); break;
            case 'reader-close': this.closeReader(); break;
            case 'user-reply': this.startUserReply(id); break;
            case 'reply-open-for': this.openReplyDialog(id); break;
            case 'delete':
                if (confirm(`确定删除这封信？此操作不能撤销（档案文件有一份会话开始时的备份）。${this.archive.letters[id]?.memories?.length ? '\n\n世界书里这封信的记忆条目也会一起删掉（别的聊天里的，下次打开那个聊天时删）。' : ''}`)) {
                    delete this.archive.letters[id];
                    if (this.draft?.id === id) this.draft = null;
                    this.store.save();
                    this.hooks.syncWorldBook?.();
                    this.show('list');
                }
                break;
            case 'save': this.saveDraft(); this.rerenderKeepScroll(); break;
            case 'send-open': this.openSendDialog(); break;
            case 'ai-fill': this.aiFillHead(); break;
            case 'edit-zoom': this.stepEditZoom(parseInt(el.dataset.step, 10)); break;
            case 'preview': this.openPreview(); break;
            case 'preview-seal': this.playPreviewAnim('seal'); break;
            case 'preview-open': this.playPreviewAnim('open'); break;
            case 'enc-add':
                this.draft.enclosures.push(normalizeEnclosure({ kind: 'other', name: '' }, this.draft.enclosures.length));
                this.draft.enclosures.at(-1).id = `ENC${Date.now().toString(36)}`;
                this.setDirty(); this.rerenderKeepScroll();
                break;
            case 'enc-del':
                this.draft.enclosures.splice(parseInt(el.dataset.i, 10), 1);
                this.setDirty(); this.rerenderKeepScroll();
                break;
            case 'enc-detect': {
                const found = extractEnclosures(this.draft.body).filter(f => !this.draft.enclosures.some(e => e.name === f.name));
                found.forEach((f, k) => { f.id = `ENC${Date.now().toString(36)}${k}`; this.draft.enclosures.push(f); });
                toastr?.[found.length ? 'success' : 'info'](found.length ? `找到 ${found.length} 件，名字和金额可以再改` : '正文里没找到“随信附上……”这样的句子');
                if (found.length) { this.setDirty(); this.rerenderKeepScroll(); }
                break;
            }
            case 'mem-recent': {
                if (this.busy) break;
                if (!this.hooks.hasChat()) { toastr?.info('先打开一个聊天'); break; }
                this.busy = true;
                el.disabled = true; el.textContent = '整理中…';
                try {
                    const got = await this.hooks.memoriesFromRecent(id);
                    if (!got.length) toastr?.info('最近的剧情里没看到有人读这封信');
                } catch (err) { toastr?.error(String(err?.message || err), '整理记忆失败'); }
                this.busy = false;
                this.openReader(id);
                break;
            }
            case 'mem-add': this.openMemoryDialog(id); break;
            case 'mem-past': this.openPastDialog(id); break;
            case 'tl-mem-toggle': {
                // 点的是折叠标题：记住开合，不打开阅读页
                if (!e.target.closest('summary')) break;
                this.tlOpen = this.tlOpen || new Set();
                setTimeout(() => { if (el.open) this.tlOpen.add(id); else this.tlOpen.delete(id); }, 0);
                break;
            }
            case 'tl-update': this.openStatusDialog({ where: 'timeline' }); break;
            case 'tl-toggle':
                this.tlExpanded = this.tlExpanded || new Set();
                if (this.tlExpanded.has(id)) this.tlExpanded.delete(id); else this.tlExpanded.add(id);
                this.rerenderKeepScroll();
                break;
            case 'tl-expand-all':
                this.tlExpanded = new Set([...this.root.querySelectorAll('.epi-tl-card[data-id]')].map(x => x.dataset.id));
                this.rerenderKeepScroll();
                break;
            case 'tl-collapse-all': this.tlExpanded = new Set(); this.rerenderKeepScroll(); break;
            case 'tl-result-close': this.tlResult = ''; this.show('timeline'); break;
            case 'scope-show-none': this.scopeSel = 'none'; this.folder = null; this.groupSel = null; this.show('list'); break;
            case 'scope-adopt-all':
            case 'scope-adopt-sel': {
                const ids = act === 'scope-adopt-all' ? this.viewLetters().map(l => l.id) : [...(this.selected || [])];
                if (!ids.length) { toastr?.info('先勾选要归过来的信'); break; }
                const n = this.hooks.assignScope(ids);
                toastr?.success(`${n} 封信归给了「${this.hooks.getScope()?.name || ''}」`);
                this.selected = new Set();
                if (act === 'scope-adopt-all') this.scopeSel = 'here';
                this.show('list');
                break;
            }
            case 'scope-delete-all':
            case 'delete-sel': {
                const ids = act === 'scope-delete-all' ? this.viewLetters().map(l => l.id) : [...(this.selected || [])];
                if (!ids.length) { toastr?.info('先勾选要删除的信'); break; }
                if (!confirm(`删除这 ${ids.length} 封信？删除前会自动备份一份档案，「设置 → 档案与备份」里能恢复。`)) break;
                try { await this.hooks.backupNow(); } catch (err) { if (!confirm(`备份失败（${err?.message || err}），还要继续删除吗？`)) break; }
                for (const id of ids) delete this.archive.letters[id];
                if (this.draft && ids.includes(this.draft.id)) this.draft = null;
                this.store.save();
                this.hooks.syncWorldBook?.();
                this.selected = new Set();
                if (act === 'scope-delete-all') this.scopeSel = 'here';
                toastr?.success(`删除了 ${ids.length} 封信`);
                this.show('list');
                break;
            }
            case 'only-pending': this.onlyPending = !this.onlyPending; if (this.onlyPending) this.onlyAwaiting = false; this.rerenderKeepScroll(); break; // 两个筛选只能开一个
            case 'only-awaiting': this.onlyAwaiting = !this.onlyAwaiting; if (this.onlyAwaiting) this.onlyPending = false; this.rerenderKeepScroll(); break;
            case 'replied-set': {
                const v = el.dataset.v;
                const cur = this.archive.letters[id]?.replied || '';
                this.hooks.saveReplied?.(id, cur === v ? '' : v); // 再点一次当前的选项 = 交回自动
                this.rerenderHere(id);
                break;
            }
            case 'list-sort-dir':
                // 先算好再写：getSettings() 每次都会换一个新对象
                { const v = !this.sortDesc(); this.hooks.getSettings().listSortDesc = v; }
                this.hooks.saveSettings();
                this.rerenderKeepScroll();
                break;
            case 'select-mode':
                this.selectMode = !this.selectMode;
                this.selected = new Set();
                this.rerenderKeepScroll();
                break;
            case 'select-all':
                this.selected = new Set([...this.root.querySelectorAll('.epi-card [data-act="read"]')].map(x => x.dataset.id));
                this.rerenderKeepScroll();
                break;
            case 'select-none': this.selected = new Set(); this.rerenderKeepScroll(); break;
            case 'group-by':
                this.groupBy = el.dataset.g;
                this.groupSel = null;
                this.listResult = '';
                this.show('list');
                break;
            case 'group-pick':
                this.groupSel = el.dataset.gv === '*' ? null : el.dataset.gv;
                this.show('list');
                break;
            case 'folder-pick':
                this.folder = el.dataset.folder === '*' ? null : el.dataset.folder;
                this.listResult = '';
                this.show('list');
                break;
            case 'folder-new': {
                const n = this.askFolderName();
                if (n) { this.store.save(); this.folder = n; this.show('list'); }
                break;
            }
            case 'folder-rename': {
                const v = prompt('新名字', this.folder);
                if (v && renameFolder(this.archive, this.folder, v)) { this.folder = cleanFolderName(v); this.store.save(); this.show('list'); }
                break;
            }
            case 'folder-delete':
                if (!confirm(`删掉文件夹「${this.folder}」？里面的 ${lettersInFolder(this.archive, this.folder).length} 封信会回到“未分类”，信不会删。`)) break;
                removeFolder(this.archive, this.folder);
                this.folder = null;
                this.store.save();
                this.show('list');
                break;
            case 'folder-update': {
                const ids = this.visibleIds || [];
                const gb = this.groupBy || 'folder';
                this.openStatusDialog({ where: 'list', letterIds: ids, label: gb === 'folder' ? (this.folder ? `📁 ${this.folder}` : '未分类') : (this.groupSel || '') });
                break;
            }
            case 'status-run': await this.runStatusUpdate(el); break;
            case 'list-result-close': this.listResult = ''; this.show('list'); break;
            case 'ev-del':
                if (!confirm('删掉这一条经过？')) break;
                await this.hooks.deleteEvent(id, el.dataset.ev);
                this.rerenderKeepScroll();
                break;
            case 'ev-add': this.toggleInline(id, 'ev'); break;
            case 'inline-cancel': { const lid = this.inlineEdit?.id; this.inlineEdit = null; if (lid) this.rerenderHere(lid); break; }
            case 'ev-save': {
                const box = el.closest('.epi-inline') || this.root;
                const v = k => box.querySelector(`#epi-ev-${k}`).value.trim();
                const ev = { type: v('type'), who: v('who'), to: v('to'), date: v('date'), place: v('place'), note: v('note') };
                if (!ev.who) { toastr?.warning('写上是谁'); break; }
                this.inlineEdit = null;
                await this.hooks.addEvent(id, ev);
                this.rerenderHere(id);
                break;
            }
            case 'now-edit': this.nowEditing = !this.nowEditing; this.rerenderKeepScroll(); break;
            case 'now-save': {
                const v = this.root.querySelector('#epi-now-date')?.value.trim() || '';
                if (v && !normalizeDate(v)) { toastr?.warning('日期写成 1890-07-05 这样'); break; }
                this.hooks.setStoryDate(v ? normalizeDate(v) : '');
                this.nowEditing = false;
                this.rerenderKeepScroll();
                break;
            }
            case 'now-infer': {
                if (!this.hooks.aiOn()) { toastr?.info('AI 接口在设置的「总开关」里关掉了'); break; }
                el.textContent = '推算中…';
                const d = await this.hooks.inferStoryDate({ force: true });
                toastr?.[d ? 'success' : 'info'](d ? `剧情日期：${d}` : '推算不出来');
                this.rerenderKeepScroll();
                break;
            }
            case 'tl-mem':
                this.openReader(id);
                setTimeout(() => this.root.querySelector('.epi-memories')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
                break;
            case 'where-edit': this.toggleInline(id, 'where'); break;
            case 'delivery-edit': this.toggleInline(id, 'dv'); break;
            case 'where-accept':
            case 'where-dismiss': {
                const readerOpen = !this.root.querySelector('.epi-reader-wrap').classList.contains('epi-hidden');
                await this.hooks.whereSuggestion(id, act === 'where-accept');
                if (readerOpen) this.openReader(id); else this.rerenderKeepScroll();
                break;
            }
            case 'where-clear':
            case 'delivery-save': {
                const readerOpen = !this.root.querySelector('.epi-reader-wrap').classList.contains('epi-hidden');
                const box = el.closest('.epi-inline') || this.root;
                if (act === 'where-clear') { this.inlineEdit = null; await this.hooks.saveWhereabouts(id, null); }
                else {
                    const v = k => box.querySelector(`#epi-dv-${k}`).value.trim();
                    const o = { state: v('state'), via: v('via'), reader: v('reader'), eta: v('eta'), arrivedAt: v('arrived'), placeTo: v('place') };
                    this.inlineEdit = null;
                    await this.hooks.saveDelivery(id, o);
                }
                if (readerOpen) this.openReader(id); else this.rerenderKeepScroll();
                break;
            }
            case 'where-save': {
                const box = el.closest('.epi-inline') || this.root;
                const v = k => box.querySelector(`#epi-where-${k}`).value.trim();
                const w = { state: v('state'), holder: v('holder'), place: v('place'), note: v('note') };
                this.inlineEdit = null;
                const readerOpen = !this.root.querySelector('.epi-reader-wrap').classList.contains('epi-hidden');
                const ok = await this.hooks.saveWhereabouts(id, w);
                if (!ok) toastr?.info('没有变化');
                if (readerOpen) this.openReader(id); else this.rerenderKeepScroll();
                break;
            }
            case 'mem-past-run': if (!this.busy) await this.runPast(id); break;
            case 'mem-backfill': await this.backfillAll(); break;
            case 'mem-clear-open': this.memClearOpen = !this.memClearOpen; this.rerenderKeepScroll(); break;
            case 'note-style-save': {
                const a = this.draft?.appearance;
                if (!a || !(a.noteDesc || a.noteWord)) { toastr?.info('先写“什么样子”或“剧情里叫它”'); break; }
                const list = this.myNoteStyles().slice();
                list.push({ id: `n${Date.now().toString(36)}`, desc: a.noteDesc || '', word: a.noteWord || '', base: a.noteBase || 'card' });
                this.hooks.getSettings().myNoteStyles = list.slice(-30);
                this.hooks.saveSettings();
                this.hooks.applyNoteVocab?.();
                toastr?.success(`存好了：以后在“纸条的样子”里直接选「★ ${a.noteWord || '纸条'}」`);
                if (this.root.querySelector('.epi-dialog-wrap:not(.epi-hidden)')) this.reopenStyleDialog();
                this.rerenderKeepScroll();
                break;
            }
            case 'note-style-del': {
                const list = this.myNoteStyles().filter(m => m.id !== el.dataset.id);
                this.hooks.getSettings().myNoteStyles = list;
                this.hooks.saveSettings();
                this.hooks.applyNoteVocab?.();
                if (this.root.querySelector('.epi-dialog-wrap:not(.epi-hidden)')) this.reopenStyleDialog();
                this.rerenderKeepScroll();
                break;
            }
            case 'note-vocab-reset': this.setS('noteWords', ''); this.setS('noteWritten', ''); this.hooks.applyNoteVocab?.(); this.rerenderKeepScroll(); toastr?.success('已恢复默认的纸条词表'); break;
            case 'fill-open': this.fillOpen = !this.fillOpen; this.rerenderKeepScroll(); break;
            case 'fill-run': this.runFill(); break;
            case 'mem-clear-run': {
                const box = el.closest('.epi-memclear');
                const o = {
                    memories: box.querySelector('#epi-mc-mem').checked,
                    events: box.querySelector('#epi-mc-ev').checked,
                    suggestions: box.querySelector('#epi-mc-sug').checked,
                    scope: box.querySelector('input[name="epi-mc-scope"]:checked')?.value || 'chat',
                };
                if (!o.memories && !o.events && !o.suggestions) { toastr?.info('至少勾一项'); break; }
                if (!confirm(`确定清除${o.scope === 'all' ? '所有聊天' : '这个聊天'}的${[o.memories && '读后记忆', o.events && 'AI 记下的经过', o.suggestions && '位置建议'].filter(Boolean).join('、')}？`)) break;
                el.disabled = true; el.textContent = '清除中…';
                try {
                    const n = await this.hooks.clearMemories(o);
                    toastr?.success(n ? `清除了 ${n} 条` : '没有可清除的');
                } catch (err) { toastr?.error(String(err?.message || err), '清除失败'); }
                this.memClearOpen = false;
                this.rerenderKeepScroll();
                break;
            }
            case 'mem-edit': this.openMemoryDialog(id, el.dataset.person); break;
            case 'mem-del':
                if (confirm(`删掉 ${el.dataset.person} 对这封信的记忆？世界书里对应的条目也会删掉。`)) {
                    await this.hooks.saveMemoryEdit(id, el.dataset.person, '');
                    this.openReader(id);
                }
                break;
            case 'mem-save': {
                const person = el.dataset.person || this.root.querySelector('#epi-mem-person')?.value.trim();
                const text = this.root.querySelector('#epi-mem-text').value;
                if (!person) { toastr?.warning('写上这是谁的记忆'); break; }
                this.closeDialog();
                await this.hooks.saveMemoryEdit(id, person, text);
                this.openReader(id);
                break;
            }
            case 'recall-save': {
                const v = this.root.querySelector('#epi-recall-keys').value;
                await this.hooks.saveRecallKeys(id, v.split(/[,，、;；\n]+/).map(x => x.trim()).filter(Boolean));
                toastr?.success('保存了');
                break;
            }
            case 'export-open': this.exportOpen = !this.exportOpen; this.rerenderKeepScroll(); break;
            case 'export-run': {
                const o = this.exportOpts();
                const range = this.root.querySelector('[data-exp="range"]:checked')?.value || 'view';
                const ids = range === 'sel' ? [...(this.selected || [])] : (this.listIds || []);
                if (range === 'sel' && !ids.length) { toastr?.info('还没有勾选信'); break; }
                const scope = this.hooks.getScope?.()?.name || '';
                this.exportLettersTo(ids.map(i => this.archive.letters[i]).filter(Boolean), o.format, `书信簿${scope ? `_${scope}` : ''}_${new Date().toISOString().slice(0, 10)}`);
                break;
            }
            case 'export-one': { const l = this.archive.letters[id]; if (l) this.exportLettersTo([l], el.dataset.format === 'txt' ? 'txt' : 'md', l.code || l.author || '书信'); break; }
            case 'copy-text': this.copyLetterText(id ? this.archive.letters[id] : this.draft); break;
            case 'mem-fact-del': await this.hooks.saveMemoryMeta(id, parseInt(el.dataset.mi, 10), { dropFact: parseInt(el.dataset.i, 10) }); this.rerenderHere(id); break;
            case 'copy-code': this.copyCode(el.closest('.epi-lh-code') ? normalizeCode(this.draft?.code) : el.dataset.code); break;
            case 'days': {
                const inp = this.root.querySelector(el.dataset.target);
                if (inp) inp.value = addDays(el.dataset.base, parseInt(el.dataset.days, 10));
                const radio = inp?.closest('label')?.querySelector('input[type="radio"]');
                if (radio) { radio.checked = true; this.syncSendDialog(); }
                const pf = el.dataset.target.slice(1).split('-').slice(0, 2).join('-');
                this.syncViaPlan(pf);
                break;
            }
            case 'send-confirm': this.confirmSend(); break;
            case 'reply-open':
                if (this.draftDirty) this.saveDraft({ silent: true });
                this.openReplyDialog(this.draft.id);
                break;
            case 'reply-confirm': {
                if (this.busy) break;
                const opts = {
                    replier: this.root.querySelector('#epi-reply-who').value,
                    replyDate: this.root.querySelector('#epi-reply-date').value.trim(),
                    length: this.root.querySelector('#epi-reply-length').value,
                };
                this.closeDialog();
                this.generateReply(id, opts);
                break;
            }
            case 'regen-reply':
                if (this.lastReply && !this.busy) this.generateReply(this.lastReply.letterId, this.lastReply);
                break;
            case 'accept-reply': this.acceptReply(); break;
            case 'accept-confirm': this.confirmAccept(); break;
            case 'translate-open': this.openTranslateDialog(); break;
            case 'translate-run': this.runTranslate(); break;
            case 'translate-copy': {
                const t = this.root.querySelector('#epi-tr-text');
                navigator.clipboard?.writeText(t.value).then(() => toastr?.success('已复制'), () => { t.select(); document.execCommand('copy'); });
                break;
            }
            case 'translate-new': this.applyTranslation(true); break;
            case 'translate-replace': this.applyTranslation(false); break;
            case 'reader-translate': this.showReaderTranslation(id); break;
            case 'import-open': this.openImportDialog(); break;
            case 'import-run': this.runImport(); break;
            case 'import-confirm': this.confirmImport(); break;
            case 'deliver-now': this.hooks.deliverNow(id); break;
            case 'via-forward': this.openForwardDialog(id); break;
            case 'forward-confirm': this.confirmForward(el.dataset.id); break;
            case 'api-test': {
                const out = this.body.querySelector('[data-role="api-result"]');
                out.textContent = '测试中……';
                testConnection(this.hooks.getSettings().api)
                    .then(r => { out.textContent = `✓ 连接成功：${r}`; })
                    .catch(err => { out.textContent = `✕ ${err.message || err}`; });
                break;
            }
            case 'api-models':
                fetchModels(this.hooks.getSettings().api)
                    .then(list => { this.modelList = list; const y = this.body.scrollTop; this.show('settings'); this.body.scrollTop = y; toastr?.success(`找到 ${list.length} 个模型，在“模型”输入框里可以选`); })
                    .catch(err => toastr?.error('获取模型列表失败：' + (err.message || err)));
                break;
            case 'date-now':
                this.hooks.inferStoryDate({ force: true }).then(d => {
                    const y = this.body.scrollTop; this.show('settings'); this.body.scrollTop = y;
                    toastr?.info(d ? `剧情日期：${d}` : '没能推算出新的日期');
                });
                break;
            case 'paper-toggle': this.paperOpen = this.paperOpen === el.dataset.id ? null : el.dataset.id; this.reopenReader(el.dataset.id); break;
            case 'wi-target-save': case 'wi-target-clear': {
                const name = act === 'wi-target-clear' ? '' : (this.root.querySelector('#epi-wi-target')?.value || '').trim();
                await this.hooks.setWiTarget?.(name);
                toastr?.success(name ? `新记忆以后写进「${name}」，以前的留在原处` : `改回聊天绑定的世界书${this.hooks.getChatBook?.() ? `「${this.hooks.getChatBook()}」` : ''}`);
                this.rerenderKeepScroll();
                break;
            }
            case 'export': this.hooks.exportArchive(); break;
            case 'bk-all': case 'bk-archive': case 'bk-settings': {
                const what = act.slice(3);
                const key = !!this.root.querySelector('#epi-bk-key')?.checked;
                try {
                    const pack = this.hooks.exportBackup(what, { includeKey: key });
                    const n = pack.archive ? Object.values(pack.archive.letters || {}).filter(l => l.status !== 'draft').length : 0;
                    toastr?.success(what === 'settings' ? '设置已存到下载文件夹' : `${n} 封信${what === 'all' ? '和设置' : ''}已存到下载文件夹`, '已备份');
                } catch (err) { toastr?.error(String(err?.message || err), '备份失败'); }
                break;
            }
            case 'bk-cancel': this.restorePending = null; this.rerenderKeepScroll(); break;
            case 'bk-restore': {
                const r = this.restorePending;
                if (!r) break;
                const archive = !!this.root.querySelector('#epi-rs-archive')?.checked;
                const sets = !!this.root.querySelector('#epi-rs-settings')?.checked;
                if (!archive && !sets) { toastr?.info('至少勾一样'); break; }
                el.disabled = true; el.textContent = '恢复中…';
                try {
                    const done = await this.hooks.applyBackup(r, { archive, settings: sets });
                    this.restorePending = null;
                    toastr?.success(`已恢复：${done.join('、')}`);
                } catch (err) { toastr?.error(String(err?.message || err), '恢复失败'); }
                this.hooks.loadBackups?.().finally(() => this.rerenderKeepScroll());
                break;
            }
            case 'bk-undo-settings':
                if (this.hooks.undoSettingsRestore?.()) toastr?.success('设置已改回恢复之前的样子');
                this.rerenderKeepScroll();
                break;
            case 'backup-now':
                try { const n = await this.hooks.backupNow(); toastr?.success(`已备份：${n}`); } catch (err) { toastr?.error(String(err?.message || err), '备份失败'); }
                this.rerenderKeepScroll();
                break;
            case 'backup-download': {
                try {
                    const text = await this.hooks.readBackup(el.dataset.name);
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
                    a.download = el.dataset.name;
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                } catch (err) { toastr?.error(String(err?.message || err)); }
                break;
            }
            case 'backup-restore': {
                const now = Object.keys(this.archive.letters).length;
                if (!confirm(`用这份备份（${el.dataset.letters} 封信）替换现在的档案（${now} 封信）？\n\n替换前会先把现在的档案另存一份“恢复前”的备份，恢复错了还能换回来。`)) break;
                try { await this.hooks.restoreBackup(el.dataset.name); toastr?.success('已恢复'); } catch (err) { toastr?.error(String(err?.message || err), '恢复失败'); }
                this.rerenderKeepScroll();
                break;
            }
            case 'backup-delete':
                if (!confirm('删掉这份备份？')) break;
                await this.hooks.removeBackup(el.dataset.name);
                this.rerenderKeepScroll();
                break;
            case 'sec-all':
                this.secInit = true;
                this.root.querySelectorAll('.epi-settings details[data-sec]').forEach(d => { d.open = el.dataset.open === '1'; });
                break;
            case 'import-file': this.root.querySelector('#epi-import-file')?.click(); break;
            case 'discard-draft':
                if (confirm('丢弃这份回信草稿？')) { this.draft = null; this.draftDirty = false; this.show('list'); }
                break;
            case 'dialog-close':
                this.closeDialog();
                if (this.tab === 'edit' && this.draft) { this.commitRaw(this.draft); this.rerenderKeepScroll(); }
                break;
            case 'style-open': this.openStyleDialog(); break;
            case 'blurb-ai': {
                const d = this.draft;
                if (!d || this.blurbBusy) break;
                if (!String(d.body || '').trim()) { toastr?.info('先写正文，AI 才能概括'); break; }
                this.commitRaw(d);
                this.blurbBusy = true; el.textContent = '✨ …'; el.disabled = true;
                try {
                    const { system, prompt } = buildBlurbPrompt(d);
                    const out = cleanBlurb(await this.hooks.blurbFor(system, prompt));
                    if (out) {
                        d.blurb = out; d.blurbAuto = true; d.blurbHash = bodyHash(d);
                        const inp = this.body.querySelector('[data-f="blurb"]');
                        if (inp) { inp.value = out; inp.classList.add('epi-lh-ai'); }
                        this.setDirty();
                    } else toastr?.info('AI 没给出简介，再试一次或自己写');
                } catch (err) { toastr?.error('概括失败：' + (err.message || err)); }
                finally { this.blurbBusy = false; const b = this.body.querySelector('[data-act="blurb-ai"]'); if (b) { b.textContent = '✨ AI 概括'; b.disabled = false; } }
                break;
            }
            case 'style-unbind': this.bindStyle(el.dataset.name, ''); this.openStyleDialog(); if (this.tab === 'people') this.rerenderKeepScroll(); break;
            case 'style-apply': {
                if (e.target.closest('[data-act="style-del"]')) break;
                const key = el.dataset.key;
                const pack = key.startsWith('mine:') ? this.archive.styles[parseInt(key.slice(5), 10)] : STYLE_PACKS.find(p => p.id === key);
                if (!pack) break;
                applyStyle(this.draft, pack);
                this.fontTouched = true;
                this.commitRaw(this.draft);
                this.closeDialog();
                this.rerenderKeepScroll();
                this.setDirty();
                toastr?.success(`已套用：${pack.name}`);
                break;
            }
            case 'style-del': {
                e.stopPropagation();
                const i = parseInt(el.dataset.key.slice(5), 10);
                const pack = this.archive.styles[i];
                if (pack && confirm(`删除款式「${pack.name}」？（用过它的信不受影响）`)) {
                    this.archive.styles.splice(i, 1);
                    this.store.save();
                    this.openStyleDialog();
                }
                break;
            }
            case 'style-save': {
                const name = prompt('给这个款式起个名字：', '');
                if (!name || !name.trim()) break;
                this.archive.styles = this.archive.styles || [];
                this.archive.styles.push({ id: `mine-${Date.now()}`, name: name.trim(), desc: '', language: this.draft.language || '', appearance: pickStyle(this.draft.appearance) });
                this.store.save();
                toastr?.success('已存为我的款式');
                this.openStyleDialog();
                break;
            }
            case 'ins-dateline': {
                const d = this.draft;
                this.insertAtCursor(formatDateLine(this.currentLang(), d.placeFrom, d.writtenAt), { ownLine: true });
                break;
            }
            case 'toggle-flourish':
                this.draft.appearance.flourish = !this.draft.appearance.flourish;
                el.classList.toggle('epi-on', this.draft.appearance.flourish);
                this.setDirty();
                toastr?.info(this.draft.appearance.flourish ? '阅读时，称呼和署名会显示为花体' : '已关闭花体称呼署名');
                break;
            case 'ins-ps': this.insertAtCursor(PS_TEXT[this.currentLang()] || PS_TEXT.zh); break;
            case 'fmt': this.wrapMark(el.dataset.mark); break;
            case 'resplit': this.resplitDraft(); this.openSections.add('segs'); this.rerenderKeepScroll(); this.setDirty(); break;
            case 'ai-analyze': this.aiAnalyzeDraft(); break;
            case 'ev-add': this.commitRaw(this.draft); this.addEvent({}); this.rerenderKeepScroll(); break;
            case 'ev-quick-sent':
                this.commitRaw(this.draft);
                this.addEvent({ type: 'sent', who: this.draft.author, date: this.draft.writtenAt });
                this.rerenderKeepScroll(); break;
            case 'ev-quick-read': {
                this.commitRaw(this.draft);
                const rs = parseNames(this.draft.recipients);
                if (!rs.length) { toastr?.info('先填收件人'); break; }
                for (const r of rs) { this.addEvent({ type: 'received', who: r }); this.addEvent({ type: 'read', who: r }); }
                this.rerenderKeepScroll(); break;
            }
            case 'ev-del':
                this.commitRaw(this.draft);
                this.draft.events = this.draft.events.filter(ev => ev.id !== id);
                this.rerenderKeepScroll(); this.setDirty(); break;
            case 'person-add': this.archive.people.push(normalizePerson({})); this.store.save(); this.show('people'); break;
            case 'person-del':
                if (confirm('删除这个人物档案？（不会删除信件）')) { this.archive.people.splice(parseInt(el.dataset.i, 10), 1); this.store.save(); this.show('people'); }
                break;
            case 'person-collect': this.collectPeople(); break;
            case 'person-example': this.loadExample(el.dataset.key); break;
            case 'preset-add': {
                const text = this.root.querySelector('#epi-np-text').value.trim();
                if (!text) break;
                this.archive.presets.push({
                    id: `custom-${Date.now()}`, text,
                    position: this.root.querySelector('#epi-np-pos').value,
                    lang: this.root.querySelector('#epi-np-lang').value,
                    era: this.root.querySelector('#epi-np-era').value.trim(),
                    note: this.root.querySelector('#epi-np-note').value.trim(),
                });
                this.store.save(); this.show('presets'); break;
            }
            case 'preset-del': this.archive.presets.splice(parseInt(el.dataset.i, 10), 1); this.store.save(); this.show('presets'); break;
            case 'preview-refresh': this.show('preview'); break;
        }
    }

    // 写信页的信纸跟着外观设置实时更新
    refreshPaper() {
        const d = this.draft;
        const paper = this.body.querySelector('.epi-paper-edit');
        if (paper && d) {
            paper.className = `${paperClasses(d)} epi-paper-edit`;
            paper.setAttribute('style', paperStyle(d));
            paper.querySelector('.epi-wear-layer')?.remove();
            paper.insertAdjacentHTML('afterbegin', paperLayer(d, hashSeed(d.id + d.author)));
        }
        const look = this.body.querySelector('[data-role="look"]');
        if (look && d) look.textContent = this.lookSummary(d.appearance);
    }

    reopenStyleDialog() {
        const dlg = this.root.querySelector('.epi-dialog');
        const y = dlg ? dlg.scrollTop : 0;
        this.openStyleDialog();
        const nd = this.root.querySelector('.epi-dialog');
        if (nd) nd.scrollTop = y;
    }

    onInput(e) {
        if (this.rendering) return;
        const t = e.target;
        const act = t.dataset.act;
        if (t.closest?.('.epi-dialog') && /^epi-(send|acc)-(mode|via|leg|target|arrival|floors)$/.test(t.name || t.id || '')) {
            const prefix = (t.name || t.id).split('-').slice(0, 2).join('-');
            if (prefix === 'epi-send') this.syncSendDialog();
            this.syncViaPlan(prefix);
            return;
        }
        if (/^epi-imp-(range|method|from|to|chars|msgs|likely)$/.test(t.id || '')) { this.updateImportEstimate(); return; }
        if ((act === 'move-folder' || act === 'move-bulk') && e.type === 'change') {
            let f = t.value;
            if (f === '__none__') return;
            if (f === '__new__') { f = this.askFolderName(); if (f == null) { this.rerenderKeepScroll(); return; } }
            const ids = act === 'move-folder' ? [t.dataset.id] : [...(this.selected || [])];
            if (!ids.length) { toastr?.info('先在左边勾选要移动的信'); t.value = '__none__'; return; }
            for (const id of ids) if (this.archive.letters[id]) this.archive.letters[id].folder = f;
            this.store.save();
            if (ids.length > 1) toastr?.success(`${ids.length} 封信移到了${f ? `「${f}」` : '“未分类”'}`);
            if (act === 'move-bulk') this.selected = new Set();
            this.rerenderKeepScroll();
            return;
        }
        if (t.dataset.f === 'folder' && t.value === '__new__' && e.type === 'change') {
            const f = this.askFolderName();
            if (this.draft) { this.draft.folder = f || this.draft.folder || ''; this.setDirty(); }
            t.outerHTML = `<select class="epi-lh-input" data-f="folder">${this.folderOptions(this.draft?.folder || '')}</select>`;
            return;
        }
        if (t.dataset.f === 'folder' && t.value === '__new__') return;
        if (act === 'lh-pick') {
            if (e.type !== 'change' || !t.value) return;
            const key = t.dataset.pick;
            const inp = this.root.querySelector(`.epi-letterhead [data-f="${key}"]`);
            if (inp) {
                if (key === 'recipients') {
                    const cur = parseNames(inp.value);
                    if (!cur.includes(t.value)) cur.push(t.value);
                    inp.value = cur.join('、');
                } else inp.value = t.value;
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                inp.dispatchEvent(new Event('change', { bubbles: true }));
            }
            t.value = '';
            return;
        }
        if (t.id === 'epi-nl-folder' && e.type === 'change') {
            this.nlSync();
            if (this.nl) this.nl.folderTouched = true;
            if (t.value === '__new__') { const f = this.askFolderName(); if (this.nl) this.nl.folder = f || this.nl.folder || ''; this.store.save(); this.show('edit'); }
            return;
        }
        if (t.classList?.contains('epi-sel')) {
            this.selected = this.selected || new Set();
            if (t.checked) this.selected.add(t.dataset.id); else this.selected.delete(t.dataset.id);
            const c = this.root.querySelector('.epi-bulkbar b');
            if (c) c.textContent = String(this.selected.size);
            const x = this.root.querySelector('[data-role="exp-sel-n"]');
            if (x) x.textContent = String(this.selected.size);
            return;
        }
        if (t.name === 'epi-st-mode' || /^epi-st-(after|recent|from|to)$/.test(t.id || '')) {
            if (t.id && t.closest('.epi-st-opt')) { const r = t.closest('.epi-st-opt').querySelector('input[type="radio"]'); if (r) r.checked = true; }
            clearTimeout(this.estTimer);
            this.estTimer = setTimeout(() => this.updateStatusEstimate(), 200);
            return;
        }
                if (act === 'scope-pick') { if (e.type === 'change') { this.scopeSel = t.value; this.folder = null; this.groupSel = null; this.selected = new Set(); this.rerenderKeepScroll(); } return; }
        if (act === 'list-sort') { if (e.type === 'change') { this.hooks.getSettings().listSort = t.value; this.hooks.saveSettings(); this.rerenderKeepScroll(); } return; }
        if (act === 'tl-folder') { if (e.type === 'change') { this.tlFolder = t.value === '*' ? null : t.value; this.show('timeline'); } return; }
        if (act === 'tl-pair') { if (e.type === 'change') { this.tlPair = t.value; this.show('timeline'); } return; }
        if (act === 'q-dv' || act === 'q-rp') {
            if (e.type !== 'change') return;
            const id = t.dataset.id;
            const l = this.archive.letters[id];
            if (!l) return;
            const done = act === 'q-dv'
                ? this.hooks.saveDelivery(id, { state: t.value, via: l.delivery?.via || '', reader: l.delivery?.reader || '' })
                : Promise.resolve(this.hooks.saveReplied?.(id, t.value));
            Promise.resolve(done).then(() => this.rerenderKeepScroll());
            return;
        }
        if (t.dataset.exp) {
            if (e.type !== 'change') return;
            if (t.dataset.exp === 'range') { this.exportRange = t.value; return; }
            this.setExportOpt(t.dataset.exp, t.type === 'checkbox' ? t.checked : t.value);
            return;
        }
        if (act === 'mem-weight') {
            if (e.type === 'change') { this.hooks.saveMemoryMeta(t.dataset.id, parseInt(t.dataset.mi, 10), { weight: t.value }).then(() => this.rerenderHere(t.dataset.id)); }
            return;
        }
        if (act === 'style-bind') {
            if (e.type !== 'change') return;
            const p = this.bindStyle(t.dataset.name, t.value);
            const pack = findStyle(this.archive, t.value);
            if (pack && this.draft) {
                // 绑定的同时套到这封信上
                applyStyle(this.draft, pack);
                this.boundLook = pack.id;
                this.commitRaw(this.draft);
                this.setDirty();
                this.rerenderKeepScroll();
            }
            this.openStyleDialog();
            toastr?.success(pack ? `以后 ${p?.name || t.dataset.name} 写的新信默认用「${pack.name}」` : `${t.dataset.name} 不再绑定款式`);
            return;
        }
        if (t.dataset?.pp && e.type === 'change') {
            const l = this.archive.letters[t.dataset.id];
            if (!l) return;
            l.appearance = l.appearance || {};
            const pp = t.dataset.pp;
            if (pp === 'cap') this.setS(t.dataset.capkey, Number(t.value) || 0);
            else if (pp === 'duplex') l.appearance.duplex = t.checked;
            else if (pp === 'sheetCap') l.appearance.sheetCap = Number(t.value) || 0;
            else if (pp === 'sheet') l.appearance.sheet = t.value;
            if (pp !== 'cap') { l.updatedAt = new Date().toISOString(); this.store.save(); }
            this.reopenReader(l.id);
            return;
        }
        if (t.classList?.contains('epi-cap-def')) {
            this.setS(t.dataset.capkey, Number(t.value) || 0);
            this.updateCount({ cap: false });
            return;
        }
        if (t.dataset.s) {
            const key = t.dataset.s;
            let v = t.type === 'checkbox' ? t.checked : t.value;
            if (t.type === 'number') v = Number(v);
            if (key === 'position' || key === 'editZoom') v = Number(v);
            this.setS(key, v);
            if (key === 'editZoom') this.applyEditZoom();
            if (key === 'enabled' || key === 'useAI') { this.hooks.syncWorldBook?.(); this.rerenderKeepScroll(); }
            if (key === 'postbox') this.renderPostbox();
            if (key === 'memory.noCopy') { this.hooks.applyNoteVocab?.(); this.hooks.syncWorldBook?.(); }
            if (key === 'memory.compact' || key === 'memory.rereadText') { this.hooks.syncWorldBook?.(); this.rerenderKeepScroll(); } // 世界书条目跟着重写
            if (key === 'trimOldLetters') { const el = this.root.querySelector('.epi-token-stats'); if (el) el.outerHTML = this.tokenStatsHtml().split('<div class="epi-row epi-trim"')[0]; }
            if (e.type === 'change' && ['api.mode', 'mode', 'viewpointMode'].includes(key)) {
                const y = this.body.scrollTop;
                this.show('settings');
                this.body.scrollTop = y;
            }
            if (key === 'onlineFonts' && v) this.hooks.loadFonts?.();
            if (key === 'noteWords' || key === 'noteWritten') this.hooks.applyNoteVocab?.();
            if (key === 'noteDetect') this.rerenderKeepScroll();
            if (key === 'fab') { this.hooks.applyFab?.(); const d = document.getElementById('epi-fab'); if (d) d.checked = !!v; }
            if (key === 'jitter') this.closeReader();
            return;
        }
        if (t.dataset.chat === 'storyDate') {
            if (e.type === 'input') this.hooks.setStoryDate(t.value.trim());
            return;
        }
        if (t.id === 'epi-bk-key') { this.bkKey = t.checked; return; }
        if (t.id === 'epi-ms-file') {
            if (e.type === 'change' && t.files?.length) { const fs = [...t.files]; t.value = ''; this.importManuscripts(fs); }
            return;
        }
        if (t.id === 'epi-import-file') {
            if (e.type === 'change') this.hooks.importFile(t);
            return;
        }
        if (t.id === 'epi-tr-target') {
            const w = this.root.querySelector('#epi-tr-custom-wrap');
            if (w) w.hidden = t.value !== '__custom';
            return;
        }
        if (t.dataset.imp !== undefined || t.dataset.impF) return;
        if (act === 'toggle-flourish-cb') {
            if (e.type !== 'change' || !this.draft) return;
            this.draft.appearance.flourish = t.checked;
            this.refreshPaper();
            this.setDirty();
            return;
        }
        if (act === 'search') {
            if (e.type !== 'input') return;
            this.search = t.value;
            const pos = t.selectionStart;
            this.show('list');
            const s = this.body.querySelector('.epi-search');
            s.focus(); s.setSelectionRange(pos, pos);
            return;
        }
        if (act === 'ins') {
            if (e.type !== 'change' || !t.value) return;
            const text = t.value;
            t.value = '';
            this.insertAtCursor(text, { ownLine: true });
            return;
        }
        if (act === 'preset-lang') {
            if (e.type !== 'change') return;
            this.presetLang = t.value;
            this.commitRaw(this.draft);
            this.rerenderKeepScroll();
            return;
        }
        const d = this.draft;
        // 选了“我的样子”：套上存的那一套（自定义 + 写在什么上 + 叫它什么 + 看起来像）
        if (t.dataset.f === 'appearance.noteStyle' && d && String(t.value).startsWith('my:')) {
            if (e.type !== 'change') return;
            const m = this.myNoteStyles().find(x => `my:${x.id}` === t.value);
            if (m) Object.assign(d.appearance, { noteStyle: 'custom', noteDesc: m.desc, noteWord: m.word, noteBase: m.base });
            this.fontTouched = true;
            this.commitRaw(d);
            this.setDirty();
            if (t.closest('.epi-dialog')) this.reopenStyleDialog();
            this.rerenderKeepScroll();
            this.fitPage();
            return;
        }
        if (t.dataset.f && d) {
            if ((t.dataset.f === 'author' || t.dataset.f === 'recipients') && e.type === 'change') setTimeout(() => this.refreshAutoCode(), 0);
            if (HEAD_FIELDS.includes(t.dataset.f)) {
                this.lhAuto?.delete(t.dataset.f);
                this.lhAI?.delete(t.dataset.f);
                t.classList.remove('epi-lh-ai');
            }
            const path = t.dataset.f.split('.');
            if (path[0] === 'appearance' && path.length === 2 && (t.value === '__follow' || t.value === '__custom')) {
                // 空着（跟随文中）/ 自定义：只记模式，原来选的样子留着当显示用的底
                d.appearance.mode = { ...(d.appearance.mode || {}), [path[1]]: t.value === '__follow' ? 'follow' : 'custom' };
            } else if (path.length === 3) {
                d[path[0]][path[1]] = { ...(d[path[0]][path[1]] || {}), [path[2]]: t.value };
            } else if (path.length === 2) {
                d[path[0]][path[1]] = t.type === 'checkbox' ? t.checked : t.value;
                if (path[0] === 'appearance' && d.appearance.mode?.[path[1]]) { const m = { ...d.appearance.mode }; delete m[path[1]]; d.appearance.mode = m; }
            } else d[path[0]] = t.value;
            if (path[0] === 'appearance') {
                if (t.dataset.f === 'appearance.inkColor') d.appearance.ink = 'custom';
                this.refreshPaper();
                this.fontTouched = true; // 自己动过外观：换写信人时不再自动套 TA 的款式
                if (t.dataset.f === 'appearance.orientation' || t.dataset.f === 'appearance.noteStyle' || t.dataset.f === 'appearance.noteBase') this.fitPage();
                if (t.dataset.f === 'appearance.noteStyle' && e.type === 'change' && !t.closest('.epi-dialog')) { this.commitRaw(d); this.rerenderKeepScroll(); this.fitPage(); }
                // 外观对话框里改了选项：重绘对话框，让说明和对比度跟着变
                if (e.type === 'change' && t.closest('.epi-dialog') && t.tagName === 'SELECT') this.reopenStyleDialog();
                else if (t.closest('.epi-dialog')) {
                    const look = this.root.querySelector('[data-role="look"]');
                    if (look) look.textContent = this.lookSummary(d.appearance);
                    const sw = this.root.querySelector('.epi-dialog .epi-ink-swatch');
                    if (sw) sw.style.background = inkColor(d.appearance);
                }
            }
            if (t.dataset.f === 'body') { this.fitPage(); this.keepCaretVisible(); this.updateCount(); }
            if (['appearance.duplex', 'appearance.size', 'appearance.orientation', 'appearance.noteStyle', 'appearance.sheet', 'appearance.sheetCap', 'language'].includes(t.dataset.f)) this.updateCount();
            // 换了纸张：自定义要多一个填字数的格子；纸的长宽比也跟着变
            if (t.dataset.f === 'appearance.sheet' && e.type === 'change') { this.commitRaw(d); this.rerenderKeepScroll(); this.fitPage(); }
            if (t.dataset.f === 'blurb') { d.blurbAuto = false; t.classList.remove('epi-lh-ai'); }
            if (t.dataset.f === 'author' && e.type === 'change' && !this.fontTouched) {
                const before = d.appearance.font;
                this.applyAuthorHand(d);
                if (d.appearance.font !== before) { this.commitRaw(d); this.rerenderKeepScroll(); }
            }
            if (t.dataset.f === 'language' && e.type === 'change' && !this.presetLang) {
                this.commitRaw(d); this.rerenderKeepScroll();
            }
            this.setDirty();
            return;
        }
        if (t.dataset.enc !== undefined && d) {
            const item = d.enclosures[parseInt(t.dataset.enc, 10)];
            if (!item) return;
            item[t.dataset.ef] = t.value;
            // 换了种类（钱要填金额、另一封信要选信）：重绘这一块
            if (t.dataset.ef === 'kind' && e.type === 'change') this.rerenderKeepScroll();
            this.setDirty();
            return;
        }
        if (t.dataset.seg && d) {
            const seg = d.segments.find(s => s.id === t.dataset.seg);
            if (seg) seg[t.dataset.sf] = t.value;
            this.setDirty();
            return;
        }
        if (t.dataset.ev && d) {
            const ev = d.events.find(x => x.id === t.dataset.ev);
            if (ev) {
                if (t.dataset.ef === 'note') { ev.note = t.value; ev.to = t.value; } else ev[t.dataset.ef] = t.value;
                if (t.dataset.ef === 'type' && e.type === 'change') { this.commitRaw(d); this.rerenderKeepScroll(); }
            }
            this.setDirty();
            return;
        }
        if (t.dataset.person !== undefined) {
            const p = this.archive.people[parseInt(t.dataset.person, 10)];
            if (!p) return;
            const f = t.dataset.pf;
            if (f === 'aliases') p.aliases = parseNames(t.value);
            else if (f === 'historical') p.historical = t.checked;
            else if (f === 'styleSamples') p.styleSamples = splitSamples(t.value);
            else if (f === 'name') p.name = t.value.trim();
            else p[f] = t.value;
            this.store.save();
        }
    }

    collectPeople() {
        const known = new Set();
        for (const p of this.archive.people) [p.name, ...(p.aliases || [])].forEach(n => known.add(String(n).toLowerCase()));
        let added = 0;
        for (const l of Object.values(this.archive.letters)) {
            for (const n of [l.author, ...l.recipients, ...l.events.map(e => e.who)]) {
                const k = String(n || '').trim();
                if (k && !known.has(k.toLowerCase())) {
                    known.add(k.toLowerCase());
                    this.archive.people.push(normalizePerson({ name: k }));
                    added++;
                }
            }
        }
        this.store.save();
        toastr?.info(`新增 ${added} 个人物`);
        this.show('people');
    }

    loadExample(key) {
        const ex = EXAMPLE_PROFILES[key];
        if (!ex) return;
        const existing = findPerson(this.archive, ex.name) || ex.aliases.map(n => findPerson(this.archive, n)).find(Boolean);
        if (existing) {
            if (!confirm(`已经有「${existing.name}」了。用示例的文风要点补充它吗？（名字、别名、样本会保留）`)) return;
            existing.historical = true;
            existing.styleSource = existing.styleSource || ex.styleSource;
            existing.styleNotes = existing.styleNotes ? existing.styleNotes + '\n' + ex.styleNotes : ex.styleNotes;
            existing.aliases = [...new Set([...existing.aliases, ...ex.aliases.filter(a => a !== existing.name)])];
        } else {
            this.archive.people.push(normalizePerson(ex));
        }
        this.openSections.add(`person-${this.archive.people.indexOf(existing || this.archive.people[this.archive.people.length - 1])}`);
        this.store.save();
        this.show('people');
        toastr?.info('已载入。文风要点是概括描述，不含书信原文；想更像的话，在「书信样本」里粘贴几段你手头的梵高书信。');
    }
}
