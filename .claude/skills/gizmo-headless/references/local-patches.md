# Local hrbx patches

Re-apply all of these after pulling upstream, then rebuild with `cargo build --release -p hrbx-cli`.

- **safeenv.** Upstream doesn't mark script environments safe, so Luau skips builtin fastcalls and the in-place `next` loop. TopbarPlus's Janitor kept 4 of 16 keys instead of Roblox's 15, and every icon threw `missing method 'clean'`. Fix: `env.set_safeenv(true)` in `make_env` in `crates/hrbx-runtime/src/scripts.rs`.
  Check: `hrbx exec "--code=local t = {} for i = 1, 16 do t['Method' .. i] = i end for k, v in next, t do t[string.lower(k)] = v end local c = 0 for k in t do if k:sub(1, 1) == 'm' then c += 1 end end return c"` prints 15. A script that calls `getfenv`/`setfenv` drops back to 4, same as Roblox.
- **Codegen:** `luau-jit` in the workspace `Cargo.toml` mlua features.
- **`load_chunk` in `scripts.rs`:** scripts, exec and loadstring load through it, and only `--!native` headers get codegen. Codegen's default compiles everything, which Roblox doesn't.
- **Vector3 fastcall:** `.set_vector_ctor("Vector3.new").set_vector_type("Vector3")` on the compiler in `debugger.rs`.
- **Raw C metamethods:** `hrbx-types/src/raw.rs` plus the `fast` modules in `vector3.rs` and `cframe.rs`. Off the hot path it falls through to the Rust closure, so error text is unchanged.
- **CFrame is tagged userdata (tag 40).** Read with `cframe::from_lua` / `Args::cframe`, push with `cframe::to_lua`. `borrow_ud::<CFrame>` no longer compiles and `ud.borrow::<CFrame>()` silently fails.
- Untested: breakpoints and coverage inside `--!native` scripts may not fire under codegen.
