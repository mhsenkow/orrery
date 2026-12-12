# Save fixtures — quality-400 I11 + Big Idea #19
# One committed save per supported version. Round-trip in `npm run test:fast` and `test:save-fuzzer`.

| File | Version | Notes |
|---|---|---|
| `v8-earth-seed42.json` | 8 | Pre-unitsHash; loadRunMeta migrates by ignoring missing hashes |
| `v9-earth-seed42.json` | 9 | Adds `unitsHash` / `fieldsHash` |
| `v10-earth-seed42.json` | 10 | Adds `orbital` block (pre-drought) |
| `v11-earth-seed42.json` | 11 | Current (`droughtB64` weather accumulator) |
