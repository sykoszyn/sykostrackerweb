$ErrorActionPreference = "Stop"
npm install
npm run build:chrome
Compress-Archive -Path dist\chrome\* -DestinationPath dist\sykostracker-chrome-1.6.4.zip -Force
Write-Host "Listo: dist\sykostracker-chrome-1.6.4.zip generado en $(Get-Location)" -ForegroundColor Green
