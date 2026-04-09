// ══════════════════════════════════════════════
//  VoiceSheet v3 — Tap Column → Speak → Auto Next Row
// ══════════════════════════════════════════════

(function () {
    'use strict';

    const API = window.location.origin;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) document.getElementById('no-speech-modal').style.display = 'flex';

    // ── DOM ──
    const $ = id => document.getElementById(id);
    const colInput      = $('col-input');
    const addColBtn     = $('add-col-btn');
    const colChips      = $('col-chips');
    const sheetCard     = $('sheet-card');
    const dlCard        = $('dl-card');
    const activeColBar  = $('active-col-bar');
    const activeColName = $('active-col-name');
    const activeRowNum  = $('active-row-num');
    const micBtn        = $('mic-btn');
    const micIcon       = $('mic-icon');
    const stopIconEl    = $('stop-icon');
    const micLabel      = $('mic-label');
    const deselectBtn   = $('deselect-btn');
    const liveBox       = $('live-box');
    const liveText      = $('live-text');
    const tHead         = $('t-head');
    const tBody         = $('t-body');
    const addRowBtn     = $('add-row-btn');
    const delRowBtn     = $('del-row-btn');
    const clearBtn      = $('clear-btn');
    const sheetTitle    = $('sheet-title');
    const downloadBtn   = $('download-btn');
    const statCols      = $('stat-cols');
    const statRows      = $('stat-rows');
    const langSelect    = $('lang-select');
    const toast         = $('toast');
    const toastText     = $('toast-text');

    // ── State ──
    let columns       = [];       // Array of strings
    let rows          = [];       // Array of arrays
    let activeCol     = -1;       // Selected column index (-1 = none)
    let currentRow    = 0;        // Current row pointer for active column
    let recognition   = null;
    let isRecording   = false;

    // ═══════════════════════
    //  Column Management
    // ═══════════════════════

    function addColumn(name) {
        name = name.trim();
        if (!name) return;
        if (columns.some(c => c.toLowerCase() === name.toLowerCase())) {
            showToast('Column already exists');
            return;
        }
        columns.push(name);
        rows.forEach(r => r.push(''));
        renderChips();
        refresh();
        colInput.value = '';
        colInput.focus();
        showToast(`"${name}" column added`);
    }

    function removeColumn(idx) {
        if (activeCol === idx) deselectColumn();
        columns.splice(idx, 1);
        rows.forEach(r => r.splice(idx, 1));
        if (columns.length === 0) { rows = []; activeCol = -1; }
        if (activeCol > idx) activeCol--;
        renderChips();
        refresh();
    }

    function renderChips() {
        colChips.innerHTML = '';
        columns.forEach((col, i) => {
            const chip = document.createElement('div');
            chip.className = 'col-chip';
            chip.innerHTML = `${esc(col)}<button class="col-chip-x" data-i="${i}">&times;</button>`;
            colChips.appendChild(chip);
        });
        colChips.querySelectorAll('.col-chip-x').forEach(btn => {
            btn.addEventListener('click', () => removeColumn(+btn.dataset.i));
        });
    }

    addColBtn.addEventListener('click', () => addColumn(colInput.value));
    colInput.addEventListener('keydown', e => { if (e.key === 'Enter') addColumn(colInput.value); });

    // ═══════════════════════
    //  Column Selection
    // ═══════════════════════

    function selectColumn(colIdx) {
        if (isRecording) stopMic();
        activeCol = colIdx;

        // Ensure at least one row exists
        if (rows.length === 0) {
            rows.push(new Array(columns.length).fill(''));
        }

        // Find first empty row in this column, or use last row, or create new
        let targetRow = rows.findIndex(r => !r[colIdx] || r[colIdx].trim() === '');
        if (targetRow === -1) {
            // All rows filled — create new row
            rows.push(new Array(columns.length).fill(''));
            targetRow = rows.length - 1;
        }
        currentRow = targetRow;

        refresh();
        showToast(`Selected "${columns[colIdx]}" — Row ${currentRow + 1}`);
    }

    function deselectColumn() {
        if (isRecording) stopMic();
        activeCol = -1;
        refresh();
    }

    deselectBtn.addEventListener('click', deselectColumn);

    // ═══════════════════════
    //  Voice Recording
    // ═══════════════════════

    micBtn.addEventListener('click', () => {
        if (!SpeechRecognition) { showToast('Speech not supported'); return; }
        if (activeCol === -1) { showToast('Select a column first'); return; }
        if (isRecording) stopMic(); else startMic();
    });

    function startMic() {
        const ci = activeCol;
        const ri = currentRow;

        recognition = new SpeechRecognition();
        recognition.lang = langSelect.value;
        recognition.continuous = false;      // ← SINGLE PHRASE then STOP
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
            isRecording = true;
            micBtn.classList.add('recording');
            micIcon.classList.add('hidden');
            stopIconEl.classList.remove('hidden');
            micLabel.textContent = 'Stop';
            liveBox.classList.remove('hidden');
            liveText.textContent = 'Listening...';
        };

        recognition.onresult = (e) => {
            let interim = '';
            let final = '';
            for (let i = e.resultIndex; i < e.results.length; i++) {
                if (e.results[i].isFinal) final += e.results[i][0].transcript;
                else interim += e.results[i][0].transcript;
            }
            liveText.textContent = final || interim || 'Listening...';

            if (final) {
                const text = final.trim();
                // Write to the cell
                rows[ri][ci] = text;
                renderTable();
                flashCell(ri, ci);
                showToast(`"${truncate(text, 25)}" → ${columns[ci]}, Row ${ri + 1}`);
            }
        };

        recognition.onerror = (e) => {
            if (e.error === 'no-speech') showToast('No speech heard');
            else if (e.error === 'not-allowed') showToast('Mic access denied');
            stopMic();
        };

        recognition.onend = () => {
            // ▶ AUTO-ADVANCE to next row after mic stops
            advanceToNextRow();
            stopMicUI();
        };

        try { recognition.start(); } catch(e) { showToast('Could not start mic'); }
    }

    function stopMic() {
        if (recognition) {
            try { recognition.abort(); } catch(e) {}
            recognition = null;
        }
        stopMicUI();
    }

    function stopMicUI() {
        isRecording = false;
        micBtn.classList.remove('recording');
        micIcon.classList.remove('hidden');
        stopIconEl.classList.add('hidden');
        micLabel.textContent = 'Speak';
        liveBox.classList.add('hidden');
        refresh();
    }

    function advanceToNextRow() {
        if (activeCol === -1) return;
        const ci = activeCol;
        const nextRow = currentRow + 1;

        if (nextRow >= rows.length) {
            // Create a new row automatically
            rows.push(new Array(columns.length).fill(''));
        }
        currentRow = nextRow;
        refresh();
    }

    // ═══════════════════════
    //  Table Rendering
    // ═══════════════════════

    function renderTable() {
        // Head
        tHead.innerHTML = '';
        const hr = document.createElement('tr');
        const thNum = document.createElement('th');
        thNum.textContent = '#';
        thNum.className = 'row-num-header';
        hr.appendChild(thNum);

        columns.forEach((col, ci) => {
            const th = document.createElement('th');
            th.textContent = col;
            th.dataset.col = ci;
            if (ci === activeCol) th.classList.add('selected');
            th.addEventListener('click', () => selectColumn(ci));
            hr.appendChild(th);
        });
        tHead.appendChild(hr);

        // Body
        tBody.innerHTML = '';
        rows.forEach((row, ri) => {
            const tr = document.createElement('tr');

            // Highlight entire active row
            if (ri === currentRow && activeCol >= 0) {
                tr.classList.add('active-row');
            }

            const tdNum = document.createElement('td');
            tdNum.textContent = ri + 1;
            tdNum.className = 'row-num';
            tdNum.title = `Click to select Row ${ri + 1}`;
            // ► Click row number to select this row
            tdNum.addEventListener('click', () => selectRow(ri));
            tr.appendChild(tdNum);

            row.forEach((val, ci) => {
                const td = document.createElement('td');
                td.textContent = val;
                td.contentEditable = 'true';
                td.dataset.row = ri;
                td.dataset.col = ci;

                // Highlight active cell
                if (ci === activeCol && ri === currentRow) {
                    td.classList.add('active-cell');
                }

                td.addEventListener('blur', () => {
                    rows[ri][ci] = td.textContent.trim();
                });
                td.addEventListener('keydown', (e) => {
                    if (e.key === 'Tab') {
                        e.preventDefault();
                        const next = td.nextElementSibling;
                        if (next && next.contentEditable === 'true') next.focus();
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        rows[ri][ci] = td.textContent.trim();
                        const nextTr = tr.nextElementSibling;
                        if (nextTr) {
                            const nextTd = nextTr.querySelectorAll('td[contenteditable]')[ci];
                            if (nextTd) nextTd.focus();
                        }
                    }
                });

                // ► Click any cell to also select that row
                td.addEventListener('focus', () => {
                    if (activeCol >= 0 && currentRow !== ri) {
                        currentRow = ri;
                        refresh();
                    }
                });

                tr.appendChild(td);
            });
            tBody.appendChild(tr);
        });
    }

    // ► Select a specific row
    function selectRow(ri) {
        if (isRecording) stopMic();
        currentRow = ri;
        refresh();
        if (activeCol >= 0) {
            showToast(`Row ${ri + 1} selected — ${columns[activeCol]}`);
        } else {
            showToast(`Row ${ri + 1} selected — tap a column header to speak`);
        }
    }

    function flashCell(ri, ci) {
        const td = tBody.querySelector(`td[data-row="${ri}"][data-col="${ci}"]`);
        if (td) {
            td.classList.remove('cell-flash');
            void td.offsetWidth;
            td.classList.add('cell-flash');
        }
    }

    // ═══════════════════════
    //  Refresh UI
    // ═══════════════════════

    function refresh() {
        const hasCols = columns.length > 0;
        const hasRows = rows.length > 0;
        const hasData = hasRows && rows.some(r => r.some(v => v.trim() !== ''));

        sheetCard.style.display = hasCols ? 'block' : 'none';
        dlCard.style.display = hasData ? 'block' : 'none';

        // Active column bar
        if (activeCol >= 0 && activeCol < columns.length) {
            activeColBar.style.display = 'flex';
            activeColName.textContent = columns[activeCol];
            activeRowNum.textContent = currentRow + 1;
        } else {
            activeColBar.style.display = 'none';
        }

        statCols.textContent = columns.length;
        statRows.textContent = rows.length;

        renderTable();
    }

    // ═══════════════════════
    //  Row Actions
    // ═══════════════════════

    addRowBtn.addEventListener('click', () => {
        if (columns.length === 0) { showToast('Add columns first'); return; }
        rows.push(new Array(columns.length).fill(''));
        if (activeCol >= 0) currentRow = rows.length - 1;
        refresh();
        showToast(`Row ${rows.length} added`);
    });

    delRowBtn.addEventListener('click', () => {
        if (rows.length === 0) { showToast('No rows'); return; }
        rows.pop();
        if (currentRow >= rows.length) currentRow = Math.max(0, rows.length - 1);
        refresh();
        showToast('Last row deleted');
    });

    clearBtn.addEventListener('click', () => {
        if (isRecording) stopMic();
        columns = []; rows = []; activeCol = -1; currentRow = 0;
        renderChips();
        refresh();
        showToast('All cleared');
    });

    // ═══════════════════════
    //  Download Excel
    // ═══════════════════════

    downloadBtn.addEventListener('click', async () => {
        if (columns.length === 0 || rows.length === 0) {
            showToast('Add data first'); return;
        }

        // Sync edits from DOM
        tBody.querySelectorAll('td[contenteditable="true"]').forEach(td => {
            const ri = +td.dataset.row, ci = +td.dataset.col;
            if (ri < rows.length && ci < rows[ri].length) rows[ri][ci] = td.textContent.trim();
        });

        // Filter out completely empty rows
        const filledRows = rows.filter(r => r.some(v => v.trim() !== ''));
        if (filledRows.length === 0) { showToast('No data to export'); return; }

        showToast('Generating Excel...');

        try {
            const res = await fetch(`${API}/api/generate-excel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title: sheetTitle.value || 'VoiceSheet Export',
                    columns,
                    rows: filledRows
                })
            });
            if (!res.ok) throw new Error();
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            const disp = res.headers.get('Content-Disposition');
            a.download = disp ? disp.split('filename=')[1]?.replace(/"/g,'') : 'VoiceSheet.xlsx';
            a.click();
            URL.revokeObjectURL(url);
            showToast('Excel downloaded ✓');
        } catch (e) {
            console.error(e);
            showToast('Download failed');
        }
    });

    // ═══════════════════════
    //  Keyboard Shortcuts
    // ═══════════════════════

    document.addEventListener('keydown', (e) => {
        // Space on body → toggle mic
        if (e.code === 'Space' && (e.target === document.body || e.target.tagName === 'MAIN')) {
            e.preventDefault();
            micBtn.click();
        }
        // Escape → deselect column
        if (e.key === 'Escape') {
            deselectColumn();
        }
    });

    // ═══════════════════════
    //  Helpers
    // ═══════════════════════

    let toastTimer = null;
    function showToast(msg) {
        toastText.textContent = msg;
        toast.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove('visible'), 2200);
    }

    function esc(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
    function truncate(s, n) { return s.length > n ? s.slice(0, n) + '…' : s; }

    // ── Init ──
    refresh();

})();
