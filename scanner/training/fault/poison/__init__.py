"""Poisoned enrolment: attacks on the few-shot fabric memory, and the audit that resists them.

A factory teaches TexPilot a fabric by photographing good cloth (``training/fault/enroll.py``).
Whoever takes those photos decides what "good" means: a supplier or inspector who slips a photo of
faulty cloth into the enrolment makes that fault look normal from then on. ``audit`` holds the
defence, and ``study`` measures attack and defence on public fabric sets
(``kaggle/poison_study``).
"""
