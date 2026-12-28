// RFC 4180 形式の CSV を組み立てる小さなユーティリティ。
// 判断の経緯は experiments/2026-12-ai-code-review/README.md に記録している。

// 表計算ソフトが数式の開始とみなす文字（OWASP の CSV Injection の推奨に合わせる）。
// TAB と CR は、それ自体が先頭にあるだけで対象にする。
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

// 先頭の空白類を読み飛ばして数式と解釈する実装があるため、
// 空白類を除いた後の先頭も確認する（例: " =1+1"、"\n=1+1"）。
const LEADING_WHITESPACE = /^\s+/;

// "-1" や "+1.5"、"1e-7" のような、厳密に10進数リテラルだけの文字列は無害化しない。
// 数式として評価されても数値になるだけで、他のセルを参照したり関数を呼んだりできない。
// 無害化すると "'-1" という文字列がそのまま出力に残り、Excel 以外で読むと値が壊れる。
// "+81-90-1234" や "-1+2" のように演算子を含むものはこのパターンに一致しないので無害化される。
const PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

// RFC 4180: カンマ、ダブルクォート、CR、LF を含むフィールドはダブルクォートで囲む。
const NEEDS_QUOTING = /[",\r\n]/;

function describe(rowIndex, column) {
  return rowIndex === undefined
    ? `column ${JSON.stringify(column)}`
    : `rows[${rowIndex}][${JSON.stringify(column)}]`;
}

function stringify(value, rowIndex, column) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    // NaN や Infinity は計算ミスの結果であることが多いので、黙って書き出さない。
    if (!Number.isFinite(value)) {
      throw new TypeError(
        `${describe(rowIndex, column)} must be a finite number, got ${value}`,
      );
    }
    return String(value);
  }
  if (typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  if (value instanceof Date) {
    // 無効な Date の toISOString() は "Invalid time value" という RangeError になり、
    // どのセルが原因か分からないため、場所を含めた TypeError にする。
    if (Number.isNaN(value.getTime())) {
      throw new TypeError(`${describe(rowIndex, column)} is an invalid Date`);
    }
    return value.toISOString();
  }
  // オブジェクトは "[object Object]"、配列は "a,b" になってしまうので受け付けない。
  // 必要なら呼び出し側で JSON.stringify などを使って文字列にしてから渡す。
  const kind = Array.isArray(value) ? "array" : typeof value;
  throw new TypeError(
    `${describe(rowIndex, column)} has unsupported type: ${kind}`,
  );
}

function neutralizeFormula(text) {
  if (PLAIN_NUMBER.test(text)) {
    return text;
  }
  if (
    FORMULA_TRIGGER.test(text) ||
    FORMULA_TRIGGER.test(text.replace(LEADING_WHITESPACE, ""))
  ) {
    return `'${text}`;
  }
  return text;
}

function escapeField(text) {
  return NEEDS_QUOTING.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function formatCell(value, rowIndex, column) {
  return escapeField(neutralizeFormula(stringify(value, rowIndex, column)));
}

/**
 * オブジェクトの配列を CSV 文字列にする。
 *
 * @param {object[]} rows 1行につき1オブジェクト。値は自身のプロパティからだけ読む。
 * @param {string[]} columns 出力する列。この順でヘッダーと各行を並べる。
 * @returns {string} 改行は CRLF。ヘッダー行を含み、最終行の後にも CRLF を付ける。
 */
export function toCsv(rows, columns) {
  if (!Array.isArray(rows)) {
    throw new TypeError("rows must be an array");
  }
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new TypeError("columns must be a non-empty array");
  }
  if (!columns.every((column) => typeof column === "string")) {
    throw new TypeError("columns must contain only strings");
  }
  // 同じ列名が2回あると、読み込む側で列を区別できないため拒否する。
  if (new Set(columns).size !== columns.length) {
    throw new TypeError("columns must not contain duplicates");
  }

  // ヘッダーも値と同じく無害化する。列名が利用者の入力（カスタム項目名など）から
  // 来る場合、ヘッダーも数式として実行されうるため。
  const lines = [columns.map((column) => formatCell(column)).join(",")];

  rows.forEach((row, rowIndex) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new TypeError(`rows[${rowIndex}] must be a plain object`);
    }
    lines.push(
      columns
        .map((column) =>
          // row[column] だと "constructor" や "toString" などの列名で
          // プロトタイプのメソッドを拾ってしまうので、自身のプロパティだけを見る。
          formatCell(
            Object.hasOwn(row, column) ? row[column] : undefined,
            rowIndex,
            column,
          ),
        )
        .join(","),
    );
  });

  return `${lines.join("\r\n")}\r\n`;
}
