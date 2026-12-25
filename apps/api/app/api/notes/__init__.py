"""Building blocks of the apprenticeship writing API (跟师笔记 / 医案整理).

``app.api.routes.notes`` keeps the router and the HTTP handlers. The code the
handlers share lives here, grouped by concern:

- ``context``   - loading a patient's writing context, selecting encounters
- ``evidence``  - evidence snapshots, the 内容依据 appendix, scope/status facts
- ``versions``  - the append-only version chain and its read model
- ``drafts``    - AI draft generation (fails closed without a writing provider)
- ``revisions`` - user revisions and the evidence-adoption preview
- ``listing``   - per-patient and global note lists

These helpers raise ``HTTPException`` themselves, which is why they sit in the
API layer and not under ``app.services``.
"""
