// RFC 4180 形式の CSV を組み立てる小さなユーティリティ。
// 判断の経緯は experiments/2026-12-ai-code-review/README.md に記録している。

// 表計算ソフトが数式の開始とみなす文字（OWASP の CSV Injection の推奨に合わせる）。
// TAB と CR は、それ自体が先頭にあるだけで対象にする。
// 全角の ＝ ＋ － ＠（U+FF1D、U+FF0B、U+FF0D、U+FF20）も対象にする。OWASP の
// CSV Injection のページに数式の開始文字として載っており、Excel（Microsoft 365）で
// UTF-8 BOM 付きの CSV を開くと "＝1+1" が 2 と評価されるという実測報告を受けたため。
const FORMULA_TRIGGER = /^[=+\-@\t\r＝＋－＠]/;

// 先頭の空白類を読み飛ばして数式と解釈する実装があるため、
// 空白類を除いた後の先頭も確認する（例: " =1+1"、"\n=1+1"）。
const LEADING_WHITESPACE = /^\s+/;

// "-1" や "+1.5"、"1e-7" のような、厳密に10進数リテラルだけの文字列は無害化しない。
// 数式として評価されても数値になるだけで、他のセルを参照したり関数を呼んだりできない。
// 無害化すると "'-1" という文字列がそのまま出力に残り、Excel 以外で読むと値が壊れる。
// "+81-90-1234" や "-1+2" のように演算子を含むものはこのパターンに一致しないので無害化される。
// 例外は半角だけ。"－１" のような全角の値はこのパターンに一致せず、無害化される。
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
    if (Number.isNaN(Date.prototype.getTime.call(value))) {
      throw new TypeError(`${describe(rowIndex, column)} is an invalid Date`);
    }
    // インスタンスやサブクラスで上書きされた toISOString() は任意の文字列
    // （"=cmd" など）を返せる。formatCell はこの結果を無害化しないので、
    // 固定書式を返す組み込みの実装を直接呼ぶ。
    return Date.prototype.toISOString.call(value);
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
  const text = stringify(value, rowIndex, column);
  // Date は組み込みの toISOString() による固定書式なので無害化しない。
  // 拡張年（"-000001-01-01T00:00:00.000Z"）は "-" で始まるが、
  // 無害化すると "'" が付いて ISO 8601 として読めなくなるため。
  return escapeField(value instanceof Date ? text : neutralizeFormula(text));
}

// Excel は先頭行が "sep=;" のような形だと区切り文字の指定として読み、表示しない。
// 先頭の列名がこの形だと、以降の行がその区切り文字で再分割され、
// このモジュールのクォートや無害化と違う位置でセルが切れる（数式対策を迂回しうる）。
// 大文字小文字は区別せずに判定する。
const SEPARATOR_DIRECTIVE = /^sep=/i;

// プロトタイプが Object.prototype か null のものだけを行として受け付ける。
// Map や Date などは自身の列を持たないことが多く、空行として黙って出力されるため。
// 配列はプロトタイプを null にされても配列のままなので、先に Array.isArray で拒否する。
function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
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
  if (!Array.isArray(columns)) {
    throw new TypeError("columns must be a non-empty array");
  }
  // 値の getter が呼び出し側の columns を書き換えると、ヘッダーと行で列がずれる
  // （例: getter の中で columns.pop() すると後ろの列の値が欠ける）。
  // ここで一度だけ写し、以降の検証・ヘッダー・行はすべてこの写しを使う。
  // slice() や Array.from() は species やイテレーターの上書きの影響を受けるので、
  // 添字で読む。欠損要素は自身の要素があるかで判定する。columns[i] だけで読むと、
  // プロトタイプに置かれた添字（Object.setPrototypeOf(new Array(1), { 0: "x" })）を
  // 拾って欠損が検証を通ってしまうため。
  const length = columns.length;
  if (length === 0) {
    throw new TypeError("columns must be a non-empty array");
  }
  const cols = new Array(length);
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(columns, i)) {
      throw new TypeError(`columns[${i}] must be a string, got a missing element`);
    }
    cols[i] = columns[i];
  }
  // every() や forEach() は配列の欠損要素（new Array(1) や [a, , b]）を飛ばすので、
  // 添字で回して欠損も undefined として検証する。
  for (let i = 0; i < cols.length; i++) {
    if (typeof cols[i] !== "string") {
      throw new TypeError(`columns[${i}] must be a string`);
    }
  }
  // 同じ列名が2回あると、読み込む側で列を区別できないため拒否する。
  if (new Set(cols).size !== cols.length) {
    throw new TypeError("columns must not contain duplicates");
  }

  // ヘッダーも値と同じく無害化する。列名が利用者の入力（カスタム項目名など）から
  // 来る場合、ヘッダーも数式として実行されうるため。
  // 先頭の列名が区切り文字の指定（"sep=;" など）に見える場合は、数式と同じく
  // 先頭に "'" を付ける。拒否ではなく無害化を選んだのは、数式の扱いと揃えるためと、
  // "sep=..." という列名自体は正当なデータでありうるため。
  const headers = cols.map((column, i) =>
    i === 0 && SEPARATOR_DIRECTIVE.test(column)
      ? escapeField(`'${column}`)
      : formatCell(column),
  );
  // "=x" と "'=x" は無害化するとどちらも "'=x" になり、出力で区別できないので拒否する。
  // "sep=;" と "'sep=;" も同様。
  if (new Set(headers).size !== headers.length) {
    throw new TypeError(
      "columns must not contain duplicates after formula neutralization",
    );
  }
  const lines = [headers.join(",")];

  // 行数は開始時点で固定する。毎回 rows.length を読むと、値の getter が rows に
  // 行を追加し続けた場合に終わらない。getter が行を減らした場合は、その添字が
  // 欠損として読まれ、下の検証で TypeError になる。
  const rowCount = rows.length;
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    const row = rows[rowIndex];
    if (!isPlainObject(row)) {
      throw new TypeError(`rows[${rowIndex}] must be a plain object`);
    }
    lines.push(
      cols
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
  }

  return `${lines.join("\r\n")}\r\n`;
}
