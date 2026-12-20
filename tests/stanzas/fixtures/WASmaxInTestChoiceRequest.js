__d(
  "WASmaxInTestChoiceRequest",
  ["WAResultOrError", "WASmaxInTestMaybeMixin", "WASmaxParseUtils"],
  function (t, n, r, o, a, i, l) {
    function e(e) {
      var t = o("WASmaxParseUtils").assertTag(e, "ib");
      if (!t.success) return t;
      var n = o("WASmaxParseUtils").literal(
        o("WASmaxParseUtils").attrString,
        e,
        "mode",
        "a",
      );
      if (!n.success) return n;
      var r = o("WASmaxParseUtils").attrString(e, "only_a");
      return r.success
        ? o("WAResultOrError").makeResult({ mode: n.value, onlyA: r.value })
        : r;
    }
    function s(e) {
      var t = o("WASmaxParseUtils").literal(
        o("WASmaxParseUtils").attrString,
        e,
        "mode",
        "b",
      );
      return t.success ? o("WAResultOrError").makeResult({ mode: t.value }) : t;
    }
    function u(t) {
      var n = e(t);
      if (n.success)
        return o("WAResultOrError").makeResult({ name: "A", value: n.value });
      var r = s(t);
      return r.success
        ? o("WAResultOrError").makeResult({ name: "B", value: r.value })
        : o("WASmaxParseUtils").errorMixinDisjunction(t, ["A", "B"], [n, r]);
    }
    function c(e) {
      var t = o("WASmaxParseUtils").assertTag(e, "ib");
      if (!t.success) return t;
      var n = o("WASmaxParseUtils").flattenedChildWithTag(e, "item");
      if (!n.success) return n;
      var r = o("WASmaxParseUtils").attrString(e, "kind");
      if (!r.success) return r;
      var a = u(e);
      if (!a.success) return a;
      var i = o("WASmaxInTestMaybeMixin").parseMaybeMixin(e);
      return o("WAResultOrError").makeResult({
        kind: r.value,
        choice: a.value,
        maybeMixin: i.success ? i.value : null,
      });
    }
    l.parseChoiceRequest = c;
  },
  98,
);
