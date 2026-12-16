# Fault model v2 retrain: 20261216-051240-full

Kernel `anastabba/texpilot-retrain-v2`, mode **full**, branch `claude/dataset-retrain`, commit `f8e42b72c529de188572164390843d235e86484c`. Started 2026-12-16T05:12:40+00:00, 89.0 min. GPU: Tesla T4.

Note: first full v2 run: all default sources, hard negatives, 10k iterations

Reference: fault-wfdd-v1 (served) on the WFDD original test split, 444 photos: macro F1 0.871 (pooled over photos, fixed threshold; v2 numbers use the rebuilt split and per-fabric calibration, so compare with the WFDD-only baseline below when it ran).

## Skipped

- source factory: not found under /tmp/texpilot-raw; upload texpilot-factory

## Errors

Stage `build`:

```
Traceback (most recent call last):
  File "/kaggle/src/script.py", line 658, in stage
    yield
  File "/kaggle/src/script.py", line 820, in build
    self.run(*args, cwd=self.code)
    ~~~~~~~~^^^^^^^^^^^^^^^^^^^^^^
  File "/kaggle/src/script.py", line 689, in run
    raise RuntimeError(f"command failed ({proc.returncode}): {args[:4]}")
RuntimeError: command failed (1): ('/usr/bin/python3', '-m', 'training.fault.dataset.build', '--raw')
```

## Stages

| Stage | Status | Minutes |
|---|---|---:|
| setup | ok | 0.23 |
| build | error | 88.74 |
