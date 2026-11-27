$ErrorActionPreference = "Stop"
npm install
npm run build
Compress-Archive -Path dist\chrome\* -DestinationPath sykostracker-chrome-v27-ready.zip -Force
Write-Host "Listo: sykostracker-chrome-v27-ready.zip generado en $(Get-Location)" -ForegroundColor Green
