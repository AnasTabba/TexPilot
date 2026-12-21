.DEFAULT_GOAL := help
VENV := .venv
PY   := $(VENV)/bin/python
PIP  := $(VENV)/bin/pip

help: ## Show this help
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk -F':.*?## ' '{printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

$(VENV):
	python3 -m venv $(VENV)

setup: $(VENV) ## Install core + dev deps (fast, no torch)
	$(PIP) install -q --upgrade pip
	$(PIP) install -q -e ".[dev,qc]"
	@echo "Ready. Run 'make test' then 'make api'."

setup-ml: setup ## Additionally install the ML stack (large download)
	$(PIP) install -q -e ".[ml]"
	$(PIP) install -q -r requirements-ml.txt

test: ## Run the test suite
	$(VENV)/bin/pytest

lint: ## Lint and check formatting
	$(VENV)/bin/ruff check .
	$(VENV)/bin/ruff format --check .

fmt: ## Auto-format
	$(VENV)/bin/ruff format .
	$(VENV)/bin/ruff check --fix .

api: ## Run the API at http://127.0.0.1:8000 (docs at /docs)
	$(VENV)/bin/uvicorn services.api.main:app --reload --port 8000

# Trained models are gitignored; they live on the team Drive (TexPilot-data/scanner-models).
MODELS_URL ?= https://drive.google.com/drive/folders/1YOY4hRylEaxD8dpRfGTt134gvJMxfv4J

models: $(VENV) ## Download the trained models (~2.9 GB with fault v2, plus the fabric-type head) into models/
	$(PIP) install -q gdown
	rm -rf models/.download
	$(VENV)/bin/gdown --folder "$(MODELS_URL)" -O models/.download
	cd models/.download && (sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)
	cat models/.download/scanner-models.tar.part-* | tar -xf -
	rm -rf models/.download
	$(MAKE) fault-v2
	$(MAKE) pk-fabric || echo "Fabric-type head not fetched: the scanner answers with local_fabric. Retry: make pk-fabric"

# Retrained fault model v2 (every-photo run 20261216-101238-full, report in
# docs/retrain-v2/2026-12-16-full-3). Published as a GitHub release asset of this repo.
FAULT_V2_URL ?= https://github.com/AnasTabba/TexPilot/releases/download/retrain-v2-2026-12-16-full-2/fault-texpilot-v2-20261216-101238-full.tar.gz
FAULT_V2_SHA256 ?= 7b62b6f367e66ba241c494af967f666a9fad65ab79b958d71b7f4186175dd690

fault-v2: $(VENV) ## Download the retrained fault model v2 (~550 MB) into models/fault-texpilot-v2
	mkdir -p models/.fault-v2
	curl -fL -o models/.fault-v2/fault-v2.tar.gz "$(FAULT_V2_URL)"
	echo "$(FAULT_V2_SHA256)  models/.fault-v2/fault-v2.tar.gz" | (sha256sum -c - 2>/dev/null || shasum -a 256 -c -)
	rm -rf models/fault-texpilot-v2
	tar -xzf models/.fault-v2/fault-v2.tar.gz -C models
	rm -rf models/.fault-v2
	$(PY) -m training.fault.export --check models/fault-texpilot-v2

# Retrained fabric-type head (khaddar, lawn, karandi ... 24 classes; Kaggle run
# 20261220-224115-train-full, report in docs/pk-fabric/20261220-224115-train-full: 0.572 macro F1,
# 58.8% top-1 on 1,825 test products, against 0.205 / 27.6% for local_fabric). A linear head
# on the served scanner-v8 Head A encoder, so it needs no other weights. The
# publish-pk-fabric workflow (.github/workflows/publish-pk-fabric.yml) copies it from its Actions
# artifact to this release asset and prints the SHA-256 in its log and summary.
PK_FABRIC_URL ?= https://github.com/AnasTabba/TexPilot/releases/download/pk-fabric-2026-12-20-full/pk-fabric-v1-20261220-224115-train-full.tar.gz
# From the publish-pk-fabric workflow's log (the pack is byte-for-byte the same on every run).
PK_FABRIC_SHA256 ?= 07002fa24913dc82523ba91793acb9f661dd1edf6d4a18287bb62a1be135438b
# Served when the folder is there (api-scanner and the Modal recipe); otherwise local_fabric.
PK_FABRIC_DIR := models/pk-fabric-v1

pk-fabric: $(VENV) ## Download the retrained fabric-type head (<1 MB) into models/pk-fabric-v1
	mkdir -p models/.pk-fabric
	curl -fL -o models/.pk-fabric/pk-fabric.tar.gz "$(PK_FABRIC_URL)"
	@echo "SHA-256 of the download:"
	@(sha256sum models/.pk-fabric/pk-fabric.tar.gz 2>/dev/null || shasum -a 256 models/.pk-fabric/pk-fabric.tar.gz)
	@if [ -n "$(PK_FABRIC_SHA256)" ]; then \
	  echo "$(PK_FABRIC_SHA256)  models/.pk-fabric/pk-fabric.tar.gz" | (sha256sum -c - 2>/dev/null || shasum -a 256 -c -); \
	else \
	  echo "PK_FABRIC_SHA256 is not set in the Makefile yet: compare the hash above with the workflow's summary."; \
	fi
	rm -rf $(PK_FABRIC_DIR)
	tar -xzf models/.pk-fabric/pk-fabric.tar.gz -C models
	rm -rf models/.pk-fabric
	$(PY) -m services.vision.fabric_type --check $(PK_FABRIC_DIR) $(if $(wildcard models/scanner-v8/bundle.json),--bundle models/scanner-v8,)

# Apple Vision OCR exists only on macOS; elsewhere the scanner runs without label OCR.
OCR ?= $(if $(filter Darwin,$(shell uname -s)),apple,none)

# Fault model folder: the retrained v2 (`make models` or `make fault-v2` fetches it).
# The old v1 or another one is one variable away (check it first):
#   make check-model FAULT_MODEL=models/fault-wfdd-v1
#   make api-scanner FAULT_MODEL=models/fault-wfdd-v1 [FAULT_FABRIC=denim-3x1]
# The Modal recipe (deployment/modal_scanner.py) serves the default below; change both together.
FAULT_MODEL ?= models/fault-texpilot-v2
# Optional: a memory bank (memory/<fabric>.npz) or thresholds key of that folder for every scan.
FAULT_FABRIC ?=
# Fabric-type head folder: the retrained one when `make pk-fabric` has fetched it, else empty
# (local_fabric from models/custom answers). Turn it off with FABRIC_TYPE_HEAD=
FABRIC_TYPE_HEAD ?= $(if $(wildcard $(PK_FABRIC_DIR)/*/head.json),$(PK_FABRIC_DIR),)

api-scanner: ## The real scanner on this machine, reachable from phones on the same wifi
# served by default: TEXPILOT_FAULT_MODEL=models/fault-texpilot-v2 (the FAULT_MODEL default above)
	TEXPILOT_VISION=scanner TEXPILOT_GARMENT_DETECTOR=owlv2 TEXPILOT_OCR_BACKEND=$(OCR) \
	TEXPILOT_FAULT_MODEL=$(FAULT_MODEL) TEXPILOT_FAULT_FABRIC=$(FAULT_FABRIC) \
	TEXPILOT_FABRIC_TYPE_HEAD=$(FABRIC_TYPE_HEAD) \
	$(VENV)/bin/uvicorn services.api.main:app --host 0.0.0.0 --port 8000

check-model: ## Check a fault model folder without torch (FAULT_MODEL=..., default the served one)
	$(PY) -m training.fault.export --check $(FAULT_MODEL)

check-data: ## Smoke-test TextileNet availability (spec risk #2)
	$(PY) scripts/check_textilenet.py $(ARGS)

clean:
	rm -rf $(VENV) .pytest_cache .ruff_cache **/__pycache__

.PHONY: help setup setup-ml setup-paddle models fault-v2 pk-fabric test lint fmt api api-scanner check-model check-data clean

PADDLE_VENV := .venv-paddle

setup-paddle: ## PaddleOCR in its own venv (its deps clash with the main ML stack)
	python3 -m venv $(PADDLE_VENV)
	$(PADDLE_VENV)/bin/pip install -q --upgrade pip
	$(PADDLE_VENV)/bin/pip install -q paddlepaddle==3.3.1 paddleocr==3.7.0
