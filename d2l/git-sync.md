## Repository: d2l-neu (fork)

```bash
git fetch upstream

git subtree split --prefix=d2l -b d2l-lib-new upstream/main

git push origin d2l-lib-new:d2l-lib --force

git branch -D d2l-lib-new
```

## Repository: learn-ml

```bash
git submodule update --remote d2l

git add d2l
git commit -m "Update D2L submodule"
git push origin main
```
