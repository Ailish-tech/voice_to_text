"""
VoiceSheet — Voice-to-Excel Backend
FastAPI server that generates styled Excel files from structured table data.
"""

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel
from typing import List, Optional
from openpyxl import Workbook
from openpyxl.styles import (
    Font, PatternFill, Alignment, Border, Side, numbers
)
from openpyxl.utils import get_column_letter
import tempfile
import os
import re
from datetime import datetime

app = FastAPI(title="VoiceSheet API", version="1.0.0")

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Models ──────────────────────────────────────────────────────────

class TableData(BaseModel):
    title: Optional[str] = "VoiceSheet Export"
    columns: List[str]
    rows: List[List[str]]


class ParseRequest(BaseModel):
    transcript: str
    existing_columns: Optional[List[str]] = None


class ParseResponse(BaseModel):
    action: str  # "create_columns", "add_row", "clear", "unknown"
    columns: Optional[List[str]] = None
    row_data: Optional[List[str]] = None
    message: str = ""


# ── AI-Powered Voice Command Parser ─────────────────────────────────

def smart_parse(transcript: str, existing_columns: list = None) -> dict:
    """
    Intelligent NLP parser for voice commands.
    Handles natural language patterns for table manipulation.
    """
    text = transcript.strip()
    text_lower = text.lower().strip()

    # ── CLEAR / RESET ───
    clear_patterns = [
        r'\b(clear|reset|start\s*over|new\s*table|delete\s*all|remove\s*all|erase)\b'
    ]
    for p in clear_patterns:
        if re.search(p, text_lower):
            return {
                "action": "clear",
                "message": "Table cleared. Ready for new data."
            }

    # ── DELETE LAST ROW ───
    delete_patterns = [
        r'\b(delete|remove|undo)\s*(the\s*)?(last|previous)\s*(row|entry|line)\b',
        r'\b(delete|remove)\s*(row|entry|line)\b',
    ]
    for p in delete_patterns:
        if re.search(p, text_lower):
            return {
                "action": "delete_row",
                "message": "Last row deleted."
            }

    # ── CREATE COLUMNS ───
    col_patterns = [
        # "create table with columns Name, Age, City"
        r'(?:create|make|set|build|new)\s*(?:a\s*)?(?:table|sheet|spreadsheet|excel)?\s*(?:with\s*)?(?:columns?|headers?|fields?)\s*[:;]?\s*(.+)',
        # "columns are Name, Age, City"
        r'(?:columns?|headers?|fields?)\s*(?:are|is|should\s*be|will\s*be)\s*[:;]?\s*(.+)',
        # "set columns Name, Age, City"
        r'(?:set|define|add)\s*(?:the\s*)?(?:columns?|headers?|fields?)\s*(?:as|to)?\s*[:;]?\s*(.+)',
        # "columns Name Age City" (direct)
        r'^(?:columns?|headers?)\s*[:;]?\s*(.+)',
    ]
    for p in col_patterns:
        m = re.search(p, text_lower)
        if m:
            raw = m.group(1).strip()
            cols = split_values(raw)
            if cols:
                # Use original case from transcript
                original_text = text[m.start(1):m.end(1)].strip()
                cols = split_values(original_text)
                return {
                    "action": "create_columns",
                    "columns": [c.strip().title() for c in cols if c.strip()],
                    "message": f"Created {len(cols)} columns."
                }

    # ── ADD ROW ───
    row_patterns = [
        # "add row John, 25, NYC"
        r'(?:add|new|insert|next|create)\s*(?:a\s*)?(?:row|entry|record|line|data)\s*[:;]?\s*(.+)',
        # "row: John, 25, NYC"
        r'^(?:row|entry|record|data)\s*[:;]\s*(.+)',
    ]
    for p in row_patterns:
        m = re.search(p, text_lower)
        if m:
            raw_start = m.start(1)
            raw_end = m.end(1)
            original_vals = text[raw_start:raw_end].strip()
            vals = split_values(original_vals)
            if vals:
                return {
                    "action": "add_row",
                    "row_data": [v.strip() for v in vals if v.strip()],
                    "message": f"Added row with {len(vals)} values."
                }

    # ── KEY-VALUE ROW (Name is John, Age is 25) ───
    kv_pattern = r'(\w+)\s+(?:is|equals?|:)\s+([^,]+)'
    kv_matches = re.findall(kv_pattern, text, re.IGNORECASE)
    if len(kv_matches) >= 2 and existing_columns:
        row_data = [''] * len(existing_columns)
        cols_lower = [c.lower() for c in existing_columns]
        matched = 0
        for key, val in kv_matches:
            key_lower = key.lower().strip()
            if key_lower in cols_lower:
                idx = cols_lower.index(key_lower)
                row_data[idx] = val.strip()
                matched += 1
        if matched >= 2:
            return {
                "action": "add_row",
                "row_data": row_data,
                "message": f"Added row (matched {matched} fields)."
            }

    # ── AUTO-DETECT: If we have columns and text looks like comma-separated values ───
    if existing_columns:
        vals = split_values(text)
        if vals and len(vals) >= 2:
            return {
                "action": "add_row",
                "row_data": [v.strip() for v in vals],
                "message": f"Auto-detected row with {len(vals)} values."
            }

    # ── UNKNOWN ───
    return {
        "action": "unknown",
        "message": "Could not understand the command. Try 'add row ...' or 'columns ...'."
    }


def split_values(text: str) -> list:
    """Split text by commas, 'and', or consistent separators."""
    text = text.strip().rstrip('.')

    # Try comma separation first
    if ',' in text:
        parts = [p.strip() for p in text.split(',')]
        # Handle "and" in last item: "A, B, and C"
        if parts and parts[-1].lower().startswith('and '):
            parts[-1] = parts[-1][4:].strip()
        return [p for p in parts if p]

    # Try "and" separation
    if ' and ' in text.lower():
        parts = re.split(r'\s+and\s+', text, flags=re.IGNORECASE)
        return [p.strip() for p in parts if p.strip()]

    # Try space separation (for simple single-word values)
    words = text.split()
    # Filter out common filler words
    fillers = {'the', 'a', 'an', 'is', 'are', 'with', 'for', 'to', 'of'}
    cleaned = [w for w in words if w.lower() not in fillers]
    if len(cleaned) >= 2:
        return cleaned

    return [text] if text else []


# ── API Endpoints ────────────────────────────────────────────────────

@app.post("/api/parse", response_model=ParseResponse)
async def parse_voice_command(req: ParseRequest):
    """Parse a voice transcript into a structured table action."""
    result = smart_parse(req.transcript, req.existing_columns)
    return ParseResponse(
        action=result.get("action", "unknown"),
        columns=result.get("columns"),
        row_data=result.get("row_data"),
        message=result.get("message", "")
    )


@app.post("/api/generate-excel")
async def generate_excel(data: TableData):
    """Generate a styled Excel file from table data."""
    if not data.columns:
        raise HTTPException(status_code=400, detail="No columns provided")

    wb = Workbook()
    ws = wb.active
    ws.title = data.title[:31] if data.title else "Sheet1"

    # ── Prepend "Sr. No." column ──
    all_columns = ["Sr. No."] + data.columns

    # ── Styling ─────────────────
    header_font = Font(
        name='Segoe UI',
        bold=True,
        size=12,
        color='FFFFFF'
    )
    header_fill = PatternFill(
        start_color='6D28D9',
        end_color='6D28D9',
        fill_type='solid'
    )
    header_alignment = Alignment(
        horizontal='center',
        vertical='center',
        wrap_text=True
    )

    sr_font = Font(name='Segoe UI', bold=True, size=11, color='6D28D9')
    sr_alignment = Alignment(horizontal='center', vertical='center')

    data_font = Font(name='Segoe UI', size=11, color='1A1A2E')
    data_alignment = Alignment(
        horizontal='left',
        vertical='center',
        wrap_text=True
    )

    thin_border = Border(
        left=Side(style='thin', color='D4D4D8'),
        right=Side(style='thin', color='D4D4D8'),
        top=Side(style='thin', color='D4D4D8'),
        bottom=Side(style='thin', color='D4D4D8')
    )

    alt_fill_1 = PatternFill(start_color='F5F3FF', end_color='F5F3FF', fill_type='solid')
    alt_fill_2 = PatternFill(start_color='FFFFFF', end_color='FFFFFF', fill_type='solid')

    # ── Headers start at row 1 (no title/subtitle) ──
    total_cols = len(all_columns)
    start_row = 1

    # ── Headers (Sr. No. + user columns) ──
    for col_idx, col_name in enumerate(all_columns, 1):
        cell = ws.cell(row=start_row, column=col_idx, value=col_name)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = header_alignment
        cell.border = thin_border
    ws.row_dimensions[start_row].height = 35

    # ── Data Rows ───────────────
    for row_idx, row_data in enumerate(data.rows):
        excel_row = start_row + 1 + row_idx

        # Sr. No. column (auto-numbered)
        sr_cell = ws.cell(row=excel_row, column=1, value=row_idx + 1)
        sr_cell.font = sr_font
        sr_cell.alignment = sr_alignment
        sr_cell.border = thin_border
        sr_cell.fill = alt_fill_1 if row_idx % 2 == 0 else alt_fill_2

        # User data columns (shifted by 1)
        for col_idx in range(len(data.columns)):
            value = row_data[col_idx] if col_idx < len(row_data) else ""
            # Try to convert numbers
            try:
                if '.' in str(value):
                    value = float(value)
                else:
                    value = int(value)
            except (ValueError, TypeError):
                pass

            cell = ws.cell(row=excel_row, column=col_idx + 2, value=value)
            cell.font = data_font
            cell.alignment = data_alignment
            cell.border = thin_border
            cell.fill = alt_fill_1 if row_idx % 2 == 0 else alt_fill_2

        ws.row_dimensions[excel_row].height = 28

    # ── Auto-width columns ──────
    # Sr. No. column
    ws.column_dimensions[get_column_letter(1)].width = 10
    # User columns
    for col_idx, col_name in enumerate(data.columns, 2):
        max_len = len(str(col_name))
        for row_data in data.rows:
            if col_idx - 2 < len(row_data):
                max_len = max(max_len, len(str(row_data[col_idx - 2])))
        adjusted_width = min(max(max_len + 4, 12), 50)
        ws.column_dimensions[get_column_letter(col_idx)].width = adjusted_width

    # ── Freeze panes ────────────
    ws.freeze_panes = f'A{start_row + 1}'

    # ── Auto-filter ─────────────
    last_col = get_column_letter(total_cols)
    last_row = start_row + len(data.rows)
    ws.auto_filter.ref = f'A{start_row}:{last_col}{last_row}'

    # ── Save ────────────────────
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix='.xlsx')
    wb.save(tmp.name)
    tmp.close()

    timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
    filename = f"VoiceSheet_{timestamp}.xlsx"

    return FileResponse(
        path=tmp.name,
        filename=filename,
        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers={
            'Content-Disposition': f'attachment; filename="{filename}"'
        }
    )


# ── Serve Static Files ───────────────────────────────────────────────

@app.get("/")
async def root():
    return FileResponse("index.html")


app.mount("/", StaticFiles(directory="."), name="static")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("server:app", host="0.0.0.0", port=8000, reload=True)
