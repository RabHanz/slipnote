import { describe, expect, it } from "vitest";
import { parseCsv } from "../lib/utils/csv";

const CASES: Record<string, string> = {
  bom: "﻿Keywords,DM_Message\nx,y",
  "spaced headers": " Name , KEYWORDS \n a , b ",
  "missing cells": "a,b,c\n1",
  "extra cells": "a,b\n1,2,3",
  "duplicate header, last wins": "a,a\n1,2",
  "carriage returns only": "a,b\r1,2\r3,4",
  "trailing newline": "a\n1\n",
  "row of commas": "a,b\n,\n1,2",
  "whitespace-only line": "a,b\n   \n1,2",
  "quoted empty": 'a,b\n"",x',
  "quote after a space": 'a,b\nx, "y,z"',
  "quote mid-field": 'a,b\nab"c,d"e,f',
  "unclosed quote": 'a,b\n"x,y\n1,2',
  "header only": "a,b",
  "only blank lines": "\n\n",
  "blank first line": "\na,b\n1,2",
  "newline in quoted header": '"a\nb",c\n1,2',
};

describe("parseCsv pins", () => {
  it("parses each case the same way", () => {
    expect(Object.fromEntries(Object.entries(CASES).map(([name, text]) => [name, parseCsv(text)]))).toMatchSnapshot();
  });
});

describe("fix in the rewrite", () => {
  it("finds the header after blank lines at the top", () => {
    expect(parseCsv("\n  \r\nkeywords,dm_message\nx,y")).toEqual([{ keywords: "x", dm_message: "y" }]);
  });
});
