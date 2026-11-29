# Sync `main` → `d2l-lib`

Sync the latest `d2l/` folder from `main` into the standalone `d2l-lib` branch.

```bash
# 1. Checkout main and create a subtree split
git checkout main
git subtree split --prefix=d2l -b d2l-lib-new

# 2. Update d2l-lib
git push origin d2l-lib-new:d2l-lib --force

# 3. Delete the temporary branch
git branch -D d2l-lib-new
```

**Notes:**
- `git subtree split` extracts the history of `d2l/` into a standalone branch.
- `--force` replaces the remote `d2l-lib` history.
- Back up `d2l-lib` first if it contains independent commits that are not yet merged into `main`.

```bash
git branch backup/d2l-lib d2l-lib
```

## Repository: learn-ml

```bash
git submodule update --remote d2l

git add d2l
git commit -m "Update D2L submodule"
git push origin main
```
