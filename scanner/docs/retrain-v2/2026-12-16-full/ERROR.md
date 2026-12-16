# Kernel anastabba/texpilot-retrain-v2 ended with status `error`

Kaggle's failure message: (none)

Lines of the log that mention an error (full tail in log-tail.txt):

```
multiprocessing.pool.RemoteTraceback: 
Traceback (most recent call last):
AttributeError: '_idat' object has no attribute 'fileno'
Traceback (most recent call last):
OSError: [Errno 28] No space left on device
Traceback (most recent call last):
OSError: [Errno 28] No space left on device
STAGE_ERROR build: RuntimeError: command failed (1): ('/usr/bin/python3', '-m', 'training.fault.dataset.build', '--raw')
## Errors
Traceback (most recent call last):
    raise RuntimeError(f"command failed ({proc.returncode}): {args[:4]}")
RuntimeError: command failed (1): ('/usr/bin/python3', '-m', 'training.fault.dataset.build', '--raw')
| build | error | 88.74 |
```
