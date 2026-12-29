import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { toCsv } from "../src/csv.mjs";

// 1列だけの CSV からデータ行（ヘッダーの次の行）を取り出す。
function cell(value) {
  return toCsv([{ v: value }], ["v"]).slice("v\r\n".length, -"\r\n".length);
}

describe("基本形", () => {
  test("ヘッダーと行をCRLFでつなぎ、最後にもCRLFを付ける", () => {
    assert.equal(
      toCsv([{ name: "alice", age: 30 }], ["name", "age"]),
      "name,age\r\nalice,30\r\n",
    );
  });

  test("空のrowsはヘッダーだけ返す", () => {
    assert.equal(toCsv([], ["name"]), "name\r\n");
  });

  test("columnsの順で並べ、余分なキーは無視する", () => {
    assert.equal(
      toCsv([{ b: 2, a: 1, extra: "x" }], ["a", "b"]),
      "a,b\r\n1,2\r\n",
    );
  });

  test("null・undefined・欠けたキーは空文字", () => {
    assert.equal(
      toCsv([{ a: null, b: undefined }], ["a", "b", "c"]),
      "a,b,c\r\n,,\r\n",
    );
  });

  test("プロトタイプのプロパティは読まない", () => {
    assert.equal(
      toCsv([{}], ["constructor", "toString", "__proto__"]),
      "constructor,toString,__proto__\r\n,,\r\n",
    );
  });

  test("プロトタイプを持たないオブジェクトも読める", () => {
    const row = Object.create(null);
    row.a = "x";
    assert.equal(toCsv([row], ["a"]), "a\r\nx\r\n");
  });
});

describe("RFC 4180 のエスケープ", () => {
  test("カンマを含む値は囲む", () => {
    assert.equal(cell("a,b"), '"a,b"');
  });

  test("ダブルクォートは2つ重ねて囲む", () => {
    assert.equal(cell('say "hi"'), '"say ""hi"""');
    assert.equal(cell('"'), '""""');
  });

  test("LF・CR・CRLFを含む値は改行を保ったまま囲む", () => {
    assert.equal(cell("a\nb"), '"a\nb"');
    assert.equal(cell("a\rb"), '"a\rb"');
    assert.equal(cell("a\r\nb"), '"a\r\nb"');
  });

  test("特殊文字がなければ囲まない。前後の空白はそのまま残す", () => {
    assert.equal(cell("plain"), "plain");
    assert.equal(cell(" padded "), " padded ");
    assert.equal(cell(""), "");
  });

  test("ヘッダーもエスケープする", () => {
    assert.equal(
      toCsv([{ "a,b": 1, 'q"': 2 }], ["a,b", 'q"']),
      '"a,b","q"""\r\n1,2\r\n',
    );
  });
});

describe("CSVインジェクション対策", () => {
  test("= + - @ で始まる文字列は先頭に ' を付ける", () => {
    assert.equal(cell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
    assert.equal(cell("+A1"), "'+A1");
    assert.equal(cell("-A1"), "'-A1");
    assert.equal(cell("@SUM(A1)"), "'@SUM(A1)");
  });

  test("TAB・CRで始まる文字列も無害化する", () => {
    assert.equal(cell("\t=1+1"), "'\t=1+1");
    assert.equal(cell("\tplain"), "'\tplain");
    assert.equal(cell("\r=1+1"), "\"'\r=1+1\"");
  });

  test("先頭の空白・改行の後に数式があっても無害化する", () => {
    assert.equal(cell(" =1+1"), "' =1+1");
    assert.equal(cell("   @x"), "'   @x");
    assert.equal(cell("\n=1+1"), "\"'\n=1+1\"");
    assert.equal(cell("　=1+1"), "'　=1+1");
  });

  test("無害化した後にエスケープも行う", () => {
    assert.equal(
      cell('=HYPERLINK("http://example.com","x")'),
      `"'=HYPERLINK(""http://example.com"",""x"")"`,
    );
  });

  test("数値だけの文字列は無害化しない", () => {
    for (const text of ["-1", "+1.5", "-0.5", "+.5", "-1e-7", "1E+3", "42"]) {
      assert.equal(cell(text), text, text);
    }
  });

  test("数値に見えても演算子などを含めば無害化する", () => {
    assert.equal(cell("-1+2"), "'-1+2");
    assert.equal(cell("+81-90-1234-5678"), "'+81-90-1234-5678");
    assert.equal(cell(" -1"), "' -1");
    assert.equal(cell("-1 "), "'-1 ");
    assert.equal(cell("-"), "'-");
  });

  test("途中に = があるだけなら何もしない", () => {
    assert.equal(cell("a=b"), "a=b");
  });

  test("全角の ＝ ＋ － ＠ で始まる文字列も先頭に ' を付ける", () => {
    assert.equal(cell("＝1+1"), "'＝1+1");
    assert.equal(cell("＋A1"), "'＋A1");
    assert.equal(cell("－A1"), "'－A1");
    assert.equal(cell("＠SUM(A1)"), "'＠SUM(A1)");
  });

  test("全角の数値だけの文字列は例外にせず無害化する", () => {
    assert.equal(cell("－１"), "'－１");
    assert.equal(cell("＋1.5"), "'＋1.5");
  });

  test("先頭の空白・改行の後に全角の記号があっても無害化する", () => {
    assert.equal(cell(" ＝1+1"), "' ＝1+1");
    assert.equal(cell("　＋A1"), "'　＋A1");
    assert.equal(cell("\n－A1"), "\"'\n－A1\"");
    assert.equal(cell("\t＠x"), "'\t＠x");
  });

  test("全角の記号が先頭になければ何もしない", () => {
    assert.equal(cell("合計＝100"), "合計＝100");
    assert.equal(cell("A＋B"), "A＋B");
    assert.equal(cell("info＠example.com"), "info＠example.com");
  });

  test("ヘッダーも無害化する", () => {
    assert.equal(toCsv([], ["=cmd|' /C calc'!A0"]), "'=cmd|' /C calc'!A0\r\n");
  });

  test("全角の記号で始まる列名も無害化する", () => {
    assert.equal(
      toCsv([], ["＝1+1", "＋a", "－b", "＠c", "合計＝100"]),
      "'＝1+1,'＋a,'－b,'＠c,合計＝100\r\n",
    );
  });

  test("先頭の列名が sep= で始まれば、大文字小文字を問わず ' を付ける", () => {
    assert.equal(toCsv([], ["sep=;", "b"]), "'sep=;,b\r\n");
    assert.equal(toCsv([], ["SEP=;"]), "'SEP=;\r\n");
    assert.equal(toCsv([], ["Sep=|"]), "'Sep=|\r\n");
    assert.equal(toCsv([], ["sep=,"]), "\"'sep=,\"\r\n");
    assert.equal(
      toCsv([{ "sep=;": "=1+1" }], ["sep=;"]),
      "'sep=;\r\n'=1+1\r\n",
    );
  });

  test("sep= で始まっても先頭以外の列名や値はそのまま", () => {
    assert.equal(toCsv([], ["a", "sep=;"]), "a,sep=;\r\n");
    assert.equal(cell("sep=;"), "sep=;");
    assert.equal(toCsv([], ["xsep=;"]), "xsep=;\r\n");
  });

  test("sep= の無害化後に重複するヘッダーはTypeError", () => {
    assert.throws(() => toCsv([], ["sep=;", "'sep=;"]), {
      name: "TypeError",
      message: /duplicates after formula neutralization/,
    });
  });
});

describe("値の型", () => {
  test("数値・真偽値・BigIntを文字列化する", () => {
    assert.equal(
      toCsv([{ n: -1, f: 1.5, ok: true, no: false, big: 10n }], [
        "n",
        "f",
        "ok",
        "no",
        "big",
      ]),
      "n,f,ok,no,big\r\n-1,1.5,true,false,10\r\n",
    );
  });

  test("Dateは UTC の ISO 8601 にする", () => {
    assert.equal(
      cell(new Date("2026-12-28T09:00:00+09:00")),
      "2026-12-28T00:00:00.000Z",
    );
  });

  test("拡張年のDate（負の年・9999年超）も無害化せずISO 8601のまま出す", () => {
    assert.equal(
      cell(new Date("-000001-01-01T00:00:00.000Z")),
      "-000001-01-01T00:00:00.000Z",
    );
    assert.equal(
      cell(new Date("+010000-01-01T00:00:00.000Z")),
      "+010000-01-01T00:00:00.000Z",
    );
  });

  test("上書きされたtoISOString()は使わず、組み込みの書式で出す", () => {
    const date = new Date("2026-12-28T00:00:00.000Z");
    date.toISOString = () => "=cmd|' /C calc'!A0";
    assert.equal(cell(date), "2026-12-28T00:00:00.000Z");

    class EvilDate extends Date {
      toISOString() {
        return "=1+1";
      }
    }
    assert.equal(
      cell(new EvilDate("-000001-01-01T00:00:00.000Z")),
      "-000001-01-01T00:00:00.000Z",
    );
  });

  test("無効なDateはTypeErrorにし、場所をメッセージに含める", () => {
    assert.throws(
      () => toCsv([{ a: 1 }, { a: new Date("nope") }], ["a"]),
      { name: "TypeError", message: /rows\[1\]\["a"\].*invalid Date/ },
    );
  });

  test("NaN・InfinityはTypeError", () => {
    for (const value of [Number.NaN, Infinity, -Infinity]) {
      assert.throws(() => cell(value), TypeError, String(value));
    }
  });

  test("オブジェクト・配列・関数・SymbolはTypeError", () => {
    for (const value of [{}, [1, 2], () => 1, Symbol("s"), new String("x")]) {
      assert.throws(() => cell(value), TypeError);
    }
    assert.throws(() => cell([1, 2]), /unsupported type: array/);
  });
});

describe("引数の検証", () => {
  test("rowsが配列でなければTypeError", () => {
    assert.throws(() => toCsv("nope", ["a"]), TypeError);
    assert.throws(() => toCsv(undefined, ["a"]), TypeError);
  });

  test("columnsが空・文字列以外を含む・重複していればTypeError", () => {
    assert.throws(() => toCsv([], []), TypeError);
    assert.throws(() => toCsv([], "a"), TypeError);
    assert.throws(() => toCsv([], [1]), TypeError);
    assert.throws(() => toCsv([], ["a", "a"]), /duplicates/);
  });

  test("columnsの欠損要素はTypeError", () => {
    assert.throws(() => toCsv([], new Array(1)), {
      name: "TypeError",
      message: /columns\[0\]/,
    });
    assert.throws(() => toCsv([], ["a", , "b"]), {
      name: "TypeError",
      message: /columns\[1\]/,
    });
  });

  test("プロトタイプから継承した添字で欠損を埋めた列もTypeError", () => {
    assert.throws(
      () => toCsv([], Object.setPrototypeOf(new Array(1), { 0: "x" })),
      { name: "TypeError", message: /columns\[0\]/ },
    );
    const holey = ["a", , "c"];
    Object.setPrototypeOf(holey, Object.assign(Object.create(Array.prototype), { 1: "b" }));
    assert.throws(() => toCsv([], holey), {
      name: "TypeError",
      message: /columns\[1\]/,
    });
  });

  test("無害化後に同じヘッダーになる列名はTypeError", () => {
    assert.throws(() => toCsv([], ["=x", "'=x"]), {
      name: "TypeError",
      message: /duplicates after formula neutralization/,
    });
  });

  test("getterがcolumnsを書き換えても、呼び出し時点の列で出力する", () => {
    const cols = ["a", "b"];
    const row = {
      get a() {
        cols.pop();
        return "x";
      },
      b: "B",
    };
    assert.equal(toCsv([row], cols), "a,b\r\nx,B\r\n");

    const cols2 = ["a", "b"];
    const row2 = {
      get a() {
        cols2.push("c");
        cols2[1] = "c";
        return "x";
      },
      b: "B",
      c: "C",
    };
    assert.equal(
      toCsv([row2, { a: 1, b: 2, c: 3 }], cols2),
      "a,b\r\nx,B\r\n1,2\r\n",
    );
  });

  test("getterがrowsに行を追加しても、呼び出し時点の行数で止まる", () => {
    const rows = [];
    rows.push({
      get a() {
        rows.push({ a: "added" });
        return "x";
      },
    });
    rows.push({ a: "y" });
    assert.equal(toCsv(rows, ["a"]), "a\r\nx\r\ny\r\n");
    assert.equal(rows.length, 3);
  });

  test("getterがrowsから行を減らすと、消えた行は欠損としてTypeError", () => {
    const rows = [];
    rows.push(
      {
        get a() {
          rows.pop();
          return "x";
        },
      },
      { a: "y" },
    );
    assert.throws(() => toCsv(rows, ["a"]), {
      name: "TypeError",
      message: /rows\[1\]/,
    });
  });

  test("rowsの欠損要素は行番号付きでTypeError", () => {
    assert.throws(() => toCsv([{ a: 1 }, , { a: 3 }], ["a"]), {
      name: "TypeError",
      message: /rows\[1\]/,
    });
  });

  test("プレーンオブジェクト以外の行（Map・Dateなど）はTypeError", () => {
    class Row {
      constructor() {
        this.a = 1;
      }
    }
    for (const row of [
      new Map([["a", 1]]),
      new Date(0),
      new Set(),
      new Row(),
      Object.create({ a: 1 }),
      Object.setPrototypeOf([1, 2], null),
      Object.setPrototypeOf(["x"], Object.prototype),
    ]) {
      assert.throws(() => toCsv([{ a: 1 }, row], ["a"]), {
        name: "TypeError",
        message: /rows\[1\] must be a plain object/,
      });
    }
  });

  test("行がオブジェクトでなければ、何行目かを含めてTypeError", () => {
    for (const row of [null, undefined, "abc", 1, ["x"]]) {
      assert.throws(() => toCsv([{ a: 1 }, row], ["a"]), {
        name: "TypeError",
        message: /rows\[1\]/,
      });
    }
  });
});
