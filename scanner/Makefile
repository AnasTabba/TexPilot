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

models: $(VENV) ## Download the trained models (~2.9 GB with fault v2) into models/
	$(PIP) install -q gdown
	rm -rf models/.download
	$(VENV)/bin/gdown --folder "$(MODELS_URL)" -O models/.download
	cd models/.download && (sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)
	cat models/.download/scanner-models.tar.part-* | tar -xf -
	rm -rf models/.download
	$(MAKE) fault-v2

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

api-scanner: ## The real scanner on this machine, reachable from phones on the same wifi
# served by default: TEXPILOT_FAULT_MODEL=models/fault-texpilot-v2 (the FAULT_MODEL default above)
	TEXPILOT_VISION=scanner TEXPILOT_GARMENT_DETECTOR=owlv2 TEXPILOT_OCR_BACKEND=$(OCR) \
	TEXPILOT_FAULT_MODEL=$(FAULT_MODEL) TEXPILOT_FAULT_FABRIC=$(FAULT_FABRIC) \
	$(VENV)/bin/uvicorn services.api.main:app --host 0.0.0.0 --port 8000

check-model: ## Check a fault model folder without torch (FAULT_MODEL=..., default the served one)
	$(PY) -m training.fault.export --check $(FAULT_MODEL)

check-data: ## Smoke-test TextileNet availability (spec risk #2)
	$(PY) scripts/check_textilenet.py $(ARGS)

clean:
	rm -rf $(VENV) .pytest_cache .ruff_cache **/__pycache__

.PHONY: help setup setup-ml setup-paddle models fault-v2 test lint fmt api api-scanner check-model check-data clean

PADDLE_VENV := .venv-paddle

setup-paddle: ## PaddleOCR in its own venv (its deps clash with the main ML stack)
	python3 -m venv $(PADDLE_VENV)
	$(PADDLE_VENV)/bin/pip install -q --upgrade pip
	$(PADDLE_VENV)/bin/pip install -q paddlepaddle==3.3.1 paddleocr==3.7.0
