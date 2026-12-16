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

models: $(VENV) ## Download the trained models (~2.3 GB) into models/
	$(PIP) install -q gdown
	rm -rf models/.download
	$(VENV)/bin/gdown --folder "$(MODELS_URL)" -O models/.download
	cd models/.download && (sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)
	cat models/.download/scanner-models.tar.part-* | tar -xf -
	rm -rf models/.download

# Apple Vision OCR exists only on macOS; elsewhere the scanner runs without label OCR.
OCR ?= $(if $(filter Darwin,$(shell uname -s)),apple,none)

# Fault model folder. A retrained one is one variable away (check it first):
#   make check-model FAULT_MODEL=models/fault-combined-v2
#   make api-scanner FAULT_MODEL=models/fault-combined-v2 [FAULT_FABRIC=denim-3x1]
# The Modal recipe (deployment/modal_scanner.py) serves the default below; change both together.
FAULT_MODEL ?= models/fault-wfdd-v1
# Optional: a memory bank (memory/<fabric>.npz) or thresholds key of that folder for every scan.
FAULT_FABRIC ?=

api-scanner: ## The real scanner on this machine, reachable from phones on the same wifi
# served by default: TEXPILOT_FAULT_MODEL=models/fault-wfdd-v1 (the FAULT_MODEL default above)
	TEXPILOT_VISION=scanner TEXPILOT_GARMENT_DETECTOR=owlv2 TEXPILOT_OCR_BACKEND=$(OCR) \
	TEXPILOT_FAULT_MODEL=$(FAULT_MODEL) TEXPILOT_FAULT_FABRIC=$(FAULT_FABRIC) \
	$(VENV)/bin/uvicorn services.api.main:app --host 0.0.0.0 --port 8000

check-model: ## Check a fault model folder without torch (FAULT_MODEL=..., default the served one)
	$(PY) -m training.fault.export --check $(FAULT_MODEL)

check-data: ## Smoke-test TextileNet availability (spec risk #2)
	$(PY) scripts/check_textilenet.py $(ARGS)

clean:
	rm -rf $(VENV) .pytest_cache .ruff_cache **/__pycache__

.PHONY: help setup setup-ml setup-paddle models test lint fmt api api-scanner check-model check-data clean

PADDLE_VENV := .venv-paddle

setup-paddle: ## PaddleOCR in its own venv (its deps clash with the main ML stack)
	python3 -m venv $(PADDLE_VENV)
	$(PADDLE_VENV)/bin/pip install -q --upgrade pip
	$(PADDLE_VENV)/bin/pip install -q paddlepaddle==3.3.1 paddleocr==3.7.0
