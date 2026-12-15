# GRAVITY AI Healthcare — Security Assessment, Load Testing & E2E Setup Guide

## 1. Automated Security Audit (SAST, DAST, Dependency Scan & Excel Reports)

### Run Locally
```powershell
cd C:\Users\USER\.gemini\antigravity\scratch\self-care-pdd-app\scripts\security
npm install
node run-security-audit.js
```

### Run Detection-Only DAST Against a Live URL (Non-Destructive)
```powershell
$env:TARGET_URL = "https://gravity-ai-healthcare-api.onrender.com"
node run-security-audit.js
```

### Generated Reports (`Vulnerability Test Results/`)
- `security-review.md`: Full technical SAST, DAST, backend stack discovery, and API endpoint report.
- `executive-summary.md`: Severity totals, top risks, and overall `/100` score.
- `dependency-report.md`: Package advisory summary (`npm audit`, secret scan, CI scanner integration).
- `endpoint-inventory.xlsx` & `findings.xlsx`: Multi-sheet Excel workbooks containing:
  1. `Security Findings`
  2. `Endpoint Inventory`
  3. `Dependency Vulnerabilities`
  4. `Risk Summary`

---

## 2. GitHub Actions DevSecOps Pipeline

Configured in [`.github/workflows/security-review.yml`](../../.github/workflows/security-review.yml).
- Automatically triggers on `push`, `pull_request`, and `workflow_dispatch`.
- Detects backend stack (`Node.js`, `Python`, `Java`, `Go`, `Ruby`, `.NET`, `PHP`).
- Runs **Gitleaks**, **Semgrep**, **Trivy**, `npm audit`, and non-destructive DAST + report generation.
- Publishes `executive-summary.md` to GitHub Actions Step Summary, uploads `Vulnerability Test Results/` artifacts, and fails builds **only** on `Critical` vulnerabilities.

---

## 3. Baseline Load Test (100 Virtual Users × 60 Seconds)

Runs strictly against an isolated local Node.js/Express server (`127.0.0.1`) so external Render/Atlas production infrastructure is never subjected to load floods:
```powershell
cd C:\Users\USER\.gemini\antigravity\scratch\self-care-pdd-app
node scripts/load/baseline-load-test.js
```
Outputs `Vulnerability Test Results/baseline-load-report.md`, `load-baseline-results.json`, and `baseline-load-results.xlsx`.

---

## 4. Selenium WebDriver E2E Suite (350+ Cases)

```powershell
cd C:\Users\USER\.gemini\antigravity\scratch\self-care-pdd-app\selenium-tests
npm install
npm test
```
Outputs `selenium-tests/reports/selenium-e2e-results.xlsx` (`Summary` + `Test Details`).

---

## 5. Appium Mobile Web E2E Suite (315+ Cases)

```powershell
cd C:\Users\USER\.gemini\antigravity\scratch\self-care-pdd-app\appium-tests
npm install
$env:APPIUM_HOME = "$PWD\.appium-home"
.\node_modules\.bin\appium.cmd driver install chromium
npm test
```
Outputs `appium-tests/reports/appium-mobile-e2e-results.xlsx` (`Summary` + `Test Details`).
Note: On hosts without Android SDK / `adb` or iOS Simulators, the suite runs via Appium Server (`v4.1.0`) + `appium-chromium-driver` mobile device emulation (`Pixel 7`, `iPhone SE`, `Android Compact`, `Tablet Portrait`).
