# ElevAsset - testnet demo (PowerShell)
# Plays the whole story with 3 Stellar CLI identities:
#   lender (default: greg), borrower = taxi owner (alice), rider (arbitre)
# Story: loan -> on-schedule ride (30/70) -> missed installment -> seized
#        (no action from the lender) -> ride pays arrears -> back to current.
# Amounts are small (testnet USDC, 7 decimals): 1 USDC = 10000000.
param(
  [string]$Contract = "CBKAIMGK4V5V3PDCBELO3OQVCB2UTGZHM7CKHG7ZHT3JCBA3KCSTQVUC",
  [string]$Usdc     = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  [string]$Lender   = "greg",
  [string]$Borrower = "alice",
  [string]$Rider    = "arbitre",
  [switch]$FundRider          # send 1.5 USDC from lender to rider first
)
$ErrorActionPreference = "Stop"
$net = @("--network", "testnet")

function Step($t) { Write-Host ""; Write-Host "=== $t ===" -ForegroundColor Cyan }
function Call($src, [string[]]$fnArgs) {
  $out = & stellar contract invoke --id $Contract @net --source-account $src --send=yes -- @fnArgs
  if ($LASTEXITCODE -ne 0) { throw "call failed: $($fnArgs -join ' ')" }
  return $out
}
function View([string[]]$fnArgs) {
  return & stellar contract invoke --id $Contract @net --source-account $Lender -- @fnArgs
}
function Show($id) {
  Write-Host ("status     : " + (View @("status", "--machine_id", $id)))
  Write-Host ("arrears    : " + (View @("arrears", "--machine_id", $id)))
  Write-Host ("controller : " + (View @("controller", "--machine_id", $id)))
}

if ($FundRider) {
  Step "Fund the rider with 1.5 USDC"
  & stellar contract invoke --id $Usdc @net --source-account $Lender -- transfer --from $Lender --to $Rider --amount 15000000
}

Step "1. Lender funds taxi: 2 USDC lent, 2.2 to repay, 0.2 every 5 min, 3 min grace, 30% of fares"
$id = Call $Lender @("create_loan", "--lender", $Lender, "--borrower", $Borrower, "--token", $Usdc,
  "--principal", "20000000", "--total_due", "22000000", "--installment", "2000000",
  "--period_secs", "300", "--grace_secs", "180", "--share_bps", "3000")
$id = "$id".Trim('"')
Write-Host "machine id : $id"
Show $id

Step "2. A ride of 0.4 USDC, loan on schedule -> 0.12 lender / 0.28 owner"
Call $Rider @("pay_ride", "--machine_id", $id, "--rider", $Rider, "--fare", "4000000")
Show $id

Step "3. The owner misses the first installment. Waiting 8 min 10 s (5 min period + 3 min grace)..."
Start-Sleep -Seconds 490
Show $id

Step "4. Next ride while SEIZED -> arrears to lender first, without any action from the lender"
Call $Rider @("pay_ride", "--machine_id", $id, "--rider", $Rider, "--fare", "4000000")
Show $id

Write-Host ""
Write-Host "Done. Every transaction above has its stellar.expert link." -ForegroundColor Green
