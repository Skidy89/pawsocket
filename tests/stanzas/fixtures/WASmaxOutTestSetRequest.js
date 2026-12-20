__d(
  "WASmaxOutTestSetRequest",
  [
    "WASmaxJsx",
    "WASmaxMixins",
    "WASmaxOutPreKeysClientRequestMixin",
    "WASmaxOutPreKeysSetOpDefaultMixin",
    "WASmaxOutPreKeysSignedPreKeyMixin",
    "WASmaxOutTestBundleMixinGroup",
  ],
  function (t, n, r, o, a, i, l) {
    function e(e) {
      var t = e.op,
        n = e.bundle,
        r = o("WASmaxOutTestBundleMixinGroup").mergeBundleMixinGroup(
          o("WASmaxMixins").optionalMerge(
            o("WASmaxOutPreKeysSetOpDefaultMixin").mergeSetOpDefaultMixin,
            o("WASmaxOutPreKeysSignedPreKeyMixin").mergeSignedPreKeyMixin(
              o("WASmaxOutPreKeysClientRequestMixin").mergeClientRequestMixin(
                o("WASmaxJsx").smax("iq", { type: "set" }),
              ),
              e,
            ),
            t,
          ),
          n,
        );
      return r;
    }
    l.makeSetRequest = e;
  },
  98,
);
