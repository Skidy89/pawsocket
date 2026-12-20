__d(
  "WASmaxOutTestBundleMixinGroup",
  [
    "WASmaxMixinGroupExhaustiveError",
    "WASmaxOutPreKeysPreKeyListMixin",
    "WASmaxOutPreKeysRegistrationIDMixin",
  ],
  function (t, n, r, o, a, i, l) {
    function e(e, t) {
      if (t.list)
        return o("WASmaxOutPreKeysPreKeyListMixin").mergePreKeyListMixin(
          e,
          t.list,
        );
      if (t.registration)
        return o(
          "WASmaxOutPreKeysRegistrationIDMixin",
        ).mergeRegistrationIDMixin(e, t.registration);
      throw new (o(
        "WASmaxMixinGroupExhaustiveError",
      ).SmaxMixinGroupExhaustiveError)();
    }
    l.mergeBundleMixinGroup = e;
  },
  98,
);
