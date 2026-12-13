param(
    [string]$Toolchain = (Join-Path $env:LOCALAPPDATA 'BudgetisationAndroid'),
    [string]$Output = (Join-Path $PSScriptRoot '../outputs/android/Budgetisation.apk')
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$jdk = Get-ChildItem -LiteralPath $Toolchain -Directory -Filter 'jdk-17*' | Sort-Object Name -Descending | Select-Object -First 1
if (!$jdk) { throw 'Un JDK 17 est requis dans le dossier de compilation.' }
$jdkBin = Join-Path $jdk.FullName 'bin'
$buildTools = Join-Path $Toolchain 'android-15'
$platform = Join-Path $Toolchain 'android-35/android.jar'
$source = Join-Path $PSScriptRoot 'app/src/main'
$outputFile = [IO.Path]::GetFullPath($Output)
$key = Join-Path $Toolchain 'budgetisation-dev.p12'
$work = Join-Path ([IO.Path]::GetTempPath()) ('budgetisation-apk-' + [Guid]::NewGuid().ToString('N'))

function Invoke-BuildTool([string]$program, [string[]]$arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "Échec de $program (code $LASTEXITCODE)." }
}

try {
    New-Item -ItemType Directory -Force $work, (Split-Path -Parent $outputFile) | Out-Null
    $res = Join-Path $work 'res'
    Copy-Item -LiteralPath (Join-Path $source 'res') -Destination $res -Recurse
    $art = Join-Path $res 'drawable-nodpi'
    New-Item -ItemType Directory -Force -Path $art | Out-Null
    Copy-Item -LiteralPath (Join-Path $repo 'public/planned-visuals/consumables/coffee.webp') (Join-Path $art 'coffee.webp')
    Copy-Item -LiteralPath (Join-Path $repo 'public/planned-visuals/composer/presets/trash-bags.webp') (Join-Path $art 'bin_bags.webp')
    Copy-Item -LiteralPath (Join-Path $repo 'public/planned-visuals/composer/presets/laundry-detergent.webp') (Join-Path $art 'detergent.webp')
    $budgetArt = [ordered]@{
        budget_purse = 'analyse-globale/clay/expenses.webp'
        budget_bank = 'planned-visuals/commerce/categories/bank.webp'
        budget_travel = 'planned-visuals/builder/clay/v22/compact/v22-art-extra-travel-intent.webp'
        travel_flight = 'planned-visuals/commerce/categories/tickets.webp'
        travel_bag = 'planned-visuals/builder/clay/v22/primary/v22-art-extra-baggage.webp'
        travel_destination = 'planned-visuals/composer/presets/beach-day.webp'
        budget_calendar = 'analyse-globale/clay/events.webp'
        budget_habit = 'planned-visuals/composer/presets/weekend-gite.webp'
        budget_groceries = 'planned-visuals/commerce/categories/groceries.webp'
        budget_tobacco = 'planned-visuals/commerce/categories/tobacco.webp'
        budget_restaurant = 'planned-visuals/composer/presets/restaurant-for-two.webp'
        budget_activity = 'planned-visuals/commerce/categories/activity.webp'
        budget_bar = 'planned-visuals/builder/clay/bar-compact/cocktail.webp'
        budget_outing = 'planned-visuals/builder/clay/v22/compact/v22-art-extra-club-festival-intent.webp'
        budget_work_meal = 'planned-visuals/builder/clay/v22/compact/v22-art-extra-workmeal-intent.webp'
        budget_shopping = 'planned-visuals/composer/presets/clothing-shopping.webp'
        budget_car = 'analyse-globale/clay/car.webp'
    }
    foreach ($resource in $budgetArt.GetEnumerator()) {
        Copy-Item -LiteralPath (Join-Path $repo ('public/' + $resource.Value)) (Join-Path $art ($resource.Key + '.webp'))
    }
    $assets = Join-Path $work 'assets'
    $visuals = Join-Path $assets 'planned-visuals'
    New-Item -ItemType Directory -Force $visuals, (Join-Path $visuals 'composer') | Out-Null
    foreach ($folder in @('consumables', 'composer/presets')) {
        Copy-Item -LiteralPath (Join-Path $repo "public/planned-visuals/$folder") -Destination (Join-Path $visuals $folder) -Recurse
    }
    foreach ($relative in @('builder/clay/drinks/shared-bottle-closed.webp', 'builder/clay/drinks/cocktail-closed.webp',
        'builder/clay/v22/compact/v22-art-extra-purchase-intent.webp', 'commerce/categories/tobacco.webp', 'commerce/categories/vape.webp')) {
        $destination = Join-Path $visuals $relative
        New-Item -ItemType Directory -Force (Split-Path -Parent $destination) | Out-Null
        Copy-Item -LiteralPath (Join-Path $repo "public/planned-visuals/$relative") -Destination $destination
    }

    $compiled = Join-Path $work 'resources.zip'
    $raw = Join-Path $work 'unsigned.apk'
    $java = Join-Path $jdkBin 'java.exe'
    $aapt2 = Join-Path $buildTools 'aapt2.exe'
    New-Item -ItemType Directory -Path (Join-Path $work 'classes'), (Join-Path $work 'dex') | Out-Null
    Invoke-BuildTool $aapt2 @('compile', '--dir', $res, '-o', $compiled)
    Invoke-BuildTool $aapt2 @('link', '-I', $platform, '--manifest', (Join-Path $source 'AndroidManifest.xml'),
        '--java', (Join-Path $work 'generated'), '-o', $raw, $compiled)
    $sourceCode = Get-ChildItem -LiteralPath (Join-Path $source 'java'), (Join-Path $work 'generated') -Recurse -Filter '*.java' |
        ForEach-Object FullName
    Invoke-BuildTool (Join-Path $jdkBin 'javac.exe') (@('-encoding', 'UTF-8', '-classpath', $platform, '-d', (Join-Path $work 'classes')) + $sourceCode)
    Invoke-BuildTool (Join-Path $jdkBin 'jar.exe') @('--create', '--file', (Join-Path $work 'classes.jar'), '-C', (Join-Path $work 'classes'), '.')
    Invoke-BuildTool $java @('-cp', (Join-Path $buildTools 'lib/d8.jar'), 'com.android.tools.r8.D8',
        '--min-api', '26', '--lib', $platform, '--output', (Join-Path $work 'dex.zip'), (Join-Path $work 'classes.jar'))
    Invoke-BuildTool 'tar.exe' @('-xf', (Join-Path $work 'dex.zip'), '-C', (Join-Path $work 'dex'))
    Invoke-BuildTool (Join-Path $jdkBin 'jar.exe') @('--update', '--file', $raw, '--no-manifest', '-C', (Join-Path $work 'dex'), 'classes.dex')

    # Android AssetManager uses slash-separated ZIP names, including for APKs built on Windows.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::Open($raw, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($asset in Get-ChildItem -LiteralPath $assets -File -Recurse) {
            $relative = $asset.FullName.Substring($assets.Length + 1).Replace('\', '/')
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $asset.FullName,
                "assets/$relative", [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally { $archive.Dispose() }

    $aligned = Join-Path $work 'aligned.apk'
    $staged = Join-Path $work 'Budgetisation.apk'
    Invoke-BuildTool (Join-Path $buildTools 'zipalign.exe') @('-f', '4', $raw, $aligned)
    if (!(Test-Path -LiteralPath $key)) {
        Invoke-BuildTool (Join-Path $jdkBin 'keytool.exe') @('-genkeypair', '-keystore', $key, '-storetype', 'PKCS12',
            '-storepass', 'android', '-alias', 'budgetisation-dev', '-keyalg', 'RSA', '-keysize', '2048',
            '-validity', '3650', '-dname', 'CN=Budgetisation Test Build')
    }
    $signer = Join-Path $buildTools 'lib/apksigner.jar'
    Invoke-BuildTool $java @('-jar', $signer, 'sign', '--ks', $key, '--ks-pass', 'pass:android',
        '--ks-key-alias', 'budgetisation-dev', '--out', $staged, $aligned)
    Invoke-BuildTool $java @('-jar', $signer, 'verify', '--verbose', $staged)
    Copy-Item -LiteralPath $staged -Destination $outputFile -Force
    Get-Item -LiteralPath $outputFile
} finally {
    $directory = Get-Item -LiteralPath $work -ErrorAction SilentlyContinue
    if ($directory -and $directory.FullName -eq $work -and $directory.Name -like 'budgetisation-apk-*') {
        Remove-Item -LiteralPath $directory.FullName -Recurse -Force
    }
}
