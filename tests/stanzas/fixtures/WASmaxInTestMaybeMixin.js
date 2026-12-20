__d(
  "WASmaxInTestMaybeMixin",
  ["WAResultOrError", "WASmaxParseUtils"],
  function (t, n, r, o, a, i, l) {
    function e(e) {
      var t = o("WASmaxParseUtils").flattenedChildWithTag(e, "item");
      if (!t.success) return t;
      var n = o("WASmaxParseUtils").literal(
        o("WASmaxParseUtils").attrString,
        e,
        "kind",
        "special",
      );
      if (!n.success) return n;
      var r = o("WASmaxParseUtils").attrString(e, "extra");
      if (!r.success) return r;
      var a = o("WASmaxParseUtils").attrString(t.value, "deep");
      return a.success
        ? o("WAResultOrError").makeResult({ extra: r.value })
        : a;
    }
    l.parseMaybeMixin = e;
  },
  98,
);
