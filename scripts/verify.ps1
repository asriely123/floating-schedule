param(
  [string]$AppPath = ''
)

$ErrorActionPreference = 'Stop'

# npm test 的正式隔离回归入口。脚本只会删除它自己在系统临时目录中创建的目录。
$projectRoot = Split-Path -Parent $PSScriptRoot
$tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\')
$runPrefix = 'floating-schedule-verify-'
$runRoot = $null
$failed = $false

function Write-Result {
  param([string]$Message)
  Write-Host ("[verify] {0}" -f $Message)
}

function Quote-ProcessArgument {
  param([string]$Value)
  # ProcessStartInfo 不经过 shell；按 Windows 命令行规则引用路径参数。
  $escaped = $Value -replace '(\\*)"', '$1$1\"'
  $escaped = $escaped -replace '(\\+)$', '$1$1'
  return '"' + $escaped + '"'
}

function Get-DescendantProcessIds {
  param([int]$ParentId)
  $children = @()
  try {
    $children = @(Get-CimInstance -ClassName Win32_Process -Filter ("ParentProcessId = {0}" -f $ParentId) -ErrorAction Stop)
  } catch {
    try {
      $children = @(Get-WmiObject -Class Win32_Process -Filter ("ParentProcessId = {0}" -f $ParentId) -ErrorAction Stop)
    } catch {
      $children = @()
    }
  }
  foreach ($child in $children) {
    $childId = [int]$child.ProcessId
    Get-DescendantProcessIds -ParentId $childId
    $childId
  }
}

function Stop-ProcessTree {
  param([int]$ProcessId)
  $descendants = @(Get-DescendantProcessIds -ParentId $ProcessId)
  # 子进程先停，避免 Electron 的 renderer/helper 在主进程退出后遗留。
  foreach ($childId in ($descendants | Select-Object -Unique | Sort-Object -Descending)) {
    Stop-Process -Id $childId -Force -ErrorAction SilentlyContinue
  }
  Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
}

function Invoke-ProcessChecked {
  param(
    [string]$FilePath,
    [string[]]$Arguments,
    [hashtable]$Environment,
    [int]$TimeoutMilliseconds,
    [string]$Label
  )

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FilePath
  $psi.Arguments = (($Arguments | ForEach-Object { Quote-ProcessArgument ([string]$_) }) -join ' ')
  $psi.WorkingDirectory = $projectRoot
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  foreach ($entry in $Environment.GetEnumerator()) {
    $psi.EnvironmentVariables[$entry.Key] = [string]$entry.Value
  }

  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $psi
  $stdout = ''
  $stderr = ''
  $timedOut = $false
  $exitCode = -1
  $started = $false
  try {
    if (-not $process.Start()) {
      throw "无法启动进程：$FilePath"
    }
    $started = $true
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit($TimeoutMilliseconds)) {
      $timedOut = $true
      Write-Result "$Label 超时（${TimeoutMilliseconds}ms），正在终止进程树"
      Stop-ProcessTree -ProcessId $process.Id
      [void]$process.WaitForExit(5000)
    }
    if ($stdoutTask.Wait(5000)) { $stdout = $stdoutTask.Result }
    if ($stderrTask.Wait(5000)) { $stderr = $stderrTask.Result }
    if (-not $timedOut -and $process.HasExited) {
      $exitCode = $process.ExitCode
    }
  } catch {
    $stderr = $_.Exception.Message
    Write-Result "$Label 启动或等待失败：$($_.Exception.Message)"
  } finally {
    if ($started -and $process -and -not $process.HasExited) {
      Stop-ProcessTree -ProcessId $process.Id
    }
    $process.Dispose()
  }

  if ($stdout) { Write-Host $stdout.TrimEnd() }
  if ($stderr) { Write-Host $stderr.TrimEnd() }
  if ($timedOut) {
    return [pscustomobject]@{ ExitCode = -1; TimedOut = $true; Output = ($stdout + "`n" + $stderr) }
  }
  return [pscustomobject]@{ ExitCode = $exitCode; TimedOut = $false; Output = ($stdout + "`n" + $stderr) }
}

function Get-CurrentEnvironment {
  $environment = @{}
  foreach ($key in [System.Environment]::GetEnvironmentVariables().Keys) {
    $environment[[string]$key] = [string][System.Environment]::GetEnvironmentVariable([string]$key)
  }
  return $environment
}

function Remove-ScheduleTestVariables {
  param([hashtable]$Environment)
  foreach ($name in @(
      'SCHEDULE_TEST_MODE', 'SCHEDULE_TEST_DATA_DIR', 'SCHEDULE_SHOT_DIR',
      'SCHEDULE_LOG_FILE', 'SCHEDULE_ISOLATED_E2E',
      'SCHEDULE_STORE_E2E', 'SCHEDULE_SHOT', 'SCHEDULE_E2E',
      'SCHEDULE_FAILURE_E2E', 'SCHEDULE_TEST_MIN_VIEWPORT',
      'SCHEDULE_TEST_RESIZE', 'SCHEDULE_EXPECT_WEEK', 'SCHEDULE_TEST_AUTOSTART'
    )) {
    [void]$Environment.Remove($name)
  }
}

function New-ElectronEnvironment {
  param([string]$LogFile, [hashtable]$Hooks)
  $environment = Get-CurrentEnvironment
  Remove-ScheduleTestVariables -Environment $environment
  $environment['SCHEDULE_TEST_MODE'] = '1'
  $environment['SCHEDULE_TEST_DATA_DIR'] = Join-Path $runRoot 'data'
  $environment['SCHEDULE_SHOT_DIR'] = Join-Path $runRoot 'shots'
  $environment['SCHEDULE_LOG_FILE'] = $LogFile
  $environment['SCHEDULE_ISOLATED_E2E'] = '1'
  foreach ($entry in $Hooks.GetEnumerator()) {
    $environment[$entry.Key] = [string]$entry.Value
  }
  return $environment
}

function Assert-ProcessResult {
  param([string]$Label, [pscustomobject]$Result)
  if ($Result.TimedOut) {
    $script:failed = $true
    Write-Result "$Label 失败：超时"
  } elseif ($Result.ExitCode -ne 0) {
    $script:failed = $true
    Write-Result "$Label 失败：退出码 $($Result.ExitCode)"
  } else {
    Write-Result "$Label 通过"
  }
}

function Assert-TestLog {
  param(
    [string]$Label,
    [string]$LogFile,
    [string[]]$ExpectedPassPatterns
  )
  if (-not (Test-Path -LiteralPath $LogFile -PathType Leaf)) {
    $script:failed = $true
    Write-Result "$Label 失败：缺少日志文件 $LogFile"
    return
  }
  $text = Get-Content -LiteralPath $LogFile -Raw -ErrorAction Stop
  if ($text -match '(?im)(?:\]\s+FAIL(?:\s|:)|\[SHOT\]\s+failed:)') {
    $script:failed = $true
    Write-Result "$Label 失败：日志含 FAIL/failed"
  }
  foreach ($pattern in $ExpectedPassPatterns) {
    if ($text -notmatch $pattern) {
      $script:failed = $true
      Write-Result "$Label 失败：缺少预期 PASS/证据：$pattern"
    }
  }
}

function Assert-ShotFile {
  param([string]$Name)
  $file = Join-Path (Join-Path $runRoot 'shots') $Name
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
    $script:failed = $true
    Write-Result "截图失败：缺少 $file"
  }
}

function Invoke-PortableSmokeCheck {
  param([string]$SourceExePath)
  # 打包产物已彻底剥离测试代码；将便携版复制到系统临时目录做黑盒启动与数据落位验收。
  $running = @(Get-Process -Name 'FloatingSchedule' -ErrorAction SilentlyContinue)
  if ($running.Count -gt 0) {
    throw '检测到已有 FloatingSchedule 实例正在运行，便携版受单实例锁保护无法并行做黑盒验收；请先退出运行中的实例再重试'
  }
  $portableDir = Join-Path $runRoot 'portable'
  New-Item -ItemType Directory -Path $portableDir -Force | Out-Null
  $stagedExe = Join-Path $portableDir ([System.IO.Path]::GetFileName($SourceExePath))
  Copy-Item -LiteralPath $SourceExePath -Destination $stagedExe -Force

  $cleanEnv = Get-CurrentEnvironment
  Remove-ScheduleTestVariables -Environment $cleanEnv
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $stagedExe
  $psi.WorkingDirectory = $portableDir
  $psi.UseShellExecute = $false
  foreach ($entry in $cleanEnv.GetEnumerator()) {
    $psi.EnvironmentVariables[$entry.Key] = [string]$entry.Value
  }

  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $psi
  $started = $false
  $schedulePath = Join-Path $portableDir 'schedule.json'
  try {
    if (-not $process.Start()) {
      throw "无法启动便携版：$stagedExe"
    }
    $started = $true
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    $ready = $false
    while ([DateTime]::UtcNow -lt $deadline) {
      if ($process.HasExited) {
        throw "便携版在完成初始化前异常退出（退出码 $($process.ExitCode)）"
      }
      if (Test-Path -LiteralPath $schedulePath -PathType Leaf) {
        try {
          $parsed = Get-Content -LiteralPath $schedulePath -Raw -Encoding UTF8 | ConvertFrom-Json
          if ($parsed.version -eq 1 -and $parsed.viewWeek -eq 1 -and $null -ne $parsed.settings -and $null -ne $parsed.weeks) {
            $ready = $true
            break
          }
        } catch {}
      }
      Start-Sleep -Milliseconds 250
    }
    if (-not $ready) {
      throw "等待便携版在隔离目录生成合法 schedule.json 超时：$schedulePath"
    }
    Write-Result '便携版黑盒启动、IPC 通信与同目录 schedule.json 落位通过'
  } finally {
    if ($started -and $process -and -not $process.HasExited) {
      Stop-ProcessTree -ProcessId $process.Id
      [void]$process.WaitForExit(5000)
    }
    $process.Dispose()
  }
}

try {
  if (-not (Test-Path -LiteralPath $projectRoot -PathType Container)) {
    throw "项目目录不存在：$projectRoot"
  }
  $runName = $runPrefix + [guid]::NewGuid().ToString('N')
  $runRoot = Join-Path $tempRoot $runName
  if (-not ([System.IO.Path]::GetFullPath($runRoot).StartsWith($tempRoot + '\', [System.StringComparison]::OrdinalIgnoreCase))) {
    throw "隔离目录不在系统临时目录内：$runRoot"
  }
  New-Item -ItemType Directory -Path $runRoot -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $runRoot 'data') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $runRoot 'shots') -Force | Out-Null
  Write-Result "隔离目录：$runRoot"

  $node = (Get-Command node.exe -ErrorAction Stop).Source

  # 1) 源码与测试模块语法检查
  $jsFiles = @(
    Get-ChildItem -Path (Join-Path $projectRoot 'src'), (Join-Path $projectRoot 'test') -Filter '*.js' -Recurse |
      Sort-Object FullName
  )
  foreach ($file in $jsFiles) {
    $relative = $file.FullName.Substring($projectRoot.Length + 1)
    $check = Invoke-ProcessChecked -FilePath $node -Arguments @('--check', $file.FullName) -Environment (Get-CurrentEnvironment) -TimeoutMilliseconds 15000 -Label "node --check $relative"
    Assert-ProcessResult -Label "node --check $relative" -Result $check
  }

  # 2) 纯 Node 单元测试（存储归一化、备份恢复、目录回退、缩减数据保留等）
  $unitFiles = @(
    Get-ChildItem -Path (Join-Path $projectRoot 'test\unit') -Filter '*.test.js' | Sort-Object FullName | ForEach-Object { $_.FullName }
  )
  if ($unitFiles.Count -eq 0) {
    throw '未找到任何单元测试文件（test\unit\*.test.js）'
  }
  $unitArgs = @('--test') + $unitFiles
  $unit = Invoke-ProcessChecked -FilePath $node -Arguments $unitArgs -Environment (Get-CurrentEnvironment) -TimeoutMilliseconds 30000 -Label 'Node 单元测试'
  Assert-ProcessResult -Label 'Node 单元测试' -Result $unit

  if ($AppPath) {
    $candidate = if ([System.IO.Path]::IsPathRooted($AppPath)) {
      $AppPath
    } else {
      Join-Path $projectRoot $AppPath
    }
    $portableExe = [System.IO.Path]::GetFullPath($candidate)
    if (-not (Test-Path -LiteralPath $portableExe -PathType Leaf)) {
      throw "缺少待测便携版可执行文件：$portableExe"
    }
    Write-Result "待测运行时：便携版黑盒 ($portableExe)"
    Invoke-PortableSmokeCheck -SourceExePath $portableExe
  } else {
    $electron = Join-Path $projectRoot 'node_modules\electron\dist\electron.exe'
    if (-not (Test-Path -LiteralPath $electron -PathType Leaf)) {
      throw "缺少 Electron 可执行文件：$electron"
    }
    Write-Result "待测运行时：Electron ($electron)"

    # 3) Electron 隔离全量 E2E 与截图门禁
    $shotLog = Join-Path $runRoot 'shot-e2e.log'
    [System.IO.File]::WriteAllText($shotLog, '')
    $shotEnv = New-ElectronEnvironment -LogFile $shotLog -Hooks @{
      SCHEDULE_SHOT = '1'
      SCHEDULE_E2E = '1'
      SCHEDULE_FAILURE_E2E = '1'
      SCHEDULE_TEST_MIN_VIEWPORT = '1'
    }
    $shot = Invoke-ProcessChecked -FilePath $electron -Arguments @('.') -Environment $shotEnv -TimeoutMilliseconds 120000 -Label 'Electron 截图与全量 E2E'
    Assert-ProcessResult -Label 'Electron 截图与全量 E2E' -Result $shot
    Assert-TestLog -Label 'Electron 截图与全量 E2E' -LogFile $shotLog -ExpectedPassPatterns @(
      '\[E2E\]\s+PASS\s+copy-empty-week-direct',
      '\[E2E\]\s+PASS\s+copy-confirm-in-app',
      '\[E2E3\]\s+PASS\s+',
      '\[E2E3\]\s+PASS\s+weekend-default-hidden',
      '\[E2E3\]\s+PASS\s+weekend-draft-does-not-preview',
      '\[E2E3\]\s+PASS\s+weekend-enabled-after-save',
      '\[E2E3\]\s+PASS\s+seven-day-highlight-range',
      '\[E2E3\]\s+PASS\s+weekend-cell-edit-saved',
      '\[E2E3\]\s+PASS\s+copy-prev-week-includes-weekend',
      '\[E2E3\]\s+PASS\s+weekend-hidden-data-retained',
      '\[E2E3\]\s+PASS\s+weekend-reshow-restores-course',
      '\[E2E3\]\s+PASS\s+weekend-keyboard-edit-cancel',
      '\[E2E3\]\s+PASS\s+weekend-blur-save',
      '\[E2E4\]\s+PASS\s+',
      '\[E2E-FAIL\]\s+PASS\s+',
      '\[E2E-FAIL\]\s+PASS\s+settings-weekend-keeps-committed-grid',
      '\[E2E-LAYOUT\]\s+PASS\s+',
      '\[E2E-LAYOUT\]\s+PASS\s+overlay-contained-in-card',
      '\[E2E-LAYOUT\]\s+PASS\s+five-day-minimum-grid',
      '\[E2E-LAYOUT\]\s+PASS\s+seven-day-minimum-grid',
      '\[E2E-LAYOUT\]\s+PASS\s+seven-day-scroll-contained',
      '\[E2E-LAYOUT\]\s+PASS\s+seven-day-header-row-aligned',
      '\[E2E-RETAIN\]\s+PASS\s+periods-shrink-keeps-course',
      '\[E2E-RETAIN\]\s+PASS\s+periods-shrink-keeps-time',
      '\[E2E-RETAIN\]\s+PASS\s+periods-shrink-hides-row',
      '\[E2E-RETAIN\]\s+PASS\s+periods-restore-shows-course',
      '\[E2E-RETAIN\]\s+PASS\s+weeks-shrink-keeps-course',
      '\[E2E-RETAIN\]\s+PASS\s+weeks-restore-shows-course',
      '\[E2E-REVIEW\]\s+PASS\s+initial-view-week-persisted',
      '\[E2E-REVIEW\]\s+PASS\s+renderer-no-global-leak',
      '\[E2E-REVIEW\]\s+PASS\s+electron-profile-isolated',
      '\[E2E-REVIEW\]\s+PASS\s+period-decrease-keeps-data',
      '\[E2E-REVIEW\]\s+PASS\s+period-increase-restores-data',
      '\[E2E-REVIEW\]\s+PASS\s+fractional-counts-rejected',
      '\[E2E-REVIEW\]\s+PASS\s+ime-composition-keeps-editor',
      '\[E2E-REVIEW\]\s+PASS\s+week-rollover-refreshes-header',
      '\[E2E-REVIEW\]\s+PASS\s+hidden-period-ignored',
      '\[E2E-REVIEW\]\s+PASS\s+period-end-not-highlighted',
      '\[E2E-REVIEW\]\s+PASS\s+native-bottom-call-succeeds',
      '\[E2E-SECURITY\]\s+PASS\s+',
      '\[SHOT\]\s+settingsOpen=true',
      '\[SHOT\]\s+resized to .*"width":46[01].*"height":32[01]'
    )
    Assert-ShotFile -Name 'dev-screenshot.png'
    Assert-ShotFile -Name 'dev-screenshot-copy-confirm.png'
    Assert-ShotFile -Name 'dev-screenshot-weekend.png'
    Assert-ShotFile -Name 'dev-screenshot-settings.png'
  }
} catch {
  $failed = $true
  Write-Result "门禁脚本异常：$($_.Exception.Message)"
} finally {
  if ($runRoot) {
    $safeToRemove = $false
    try {
      $rootItem = Get-Item -LiteralPath $runRoot -Force -ErrorAction Stop
      $rootFull = [System.IO.Path]::GetFullPath($rootItem.FullName).TrimEnd('\')
      $tempFull = [System.IO.Path]::GetFullPath($tempRoot).TrimEnd('\')
      $safeToRemove = $rootItem.PSIsContainer -and
        (($rootItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) -and
        $rootItem.Name.StartsWith($runPrefix, [System.StringComparison]::OrdinalIgnoreCase) -and
        ([System.IO.Path]::GetDirectoryName($rootFull).TrimEnd('\') -ieq $tempFull) -and
        $rootFull.StartsWith($tempFull + '\', [System.StringComparison]::OrdinalIgnoreCase)
    } catch {
      $safeToRemove = $false
    }
    if ($safeToRemove) {
      try {
        Remove-Item -LiteralPath $runRoot -Recurse -Force -ErrorAction Stop
        Write-Result '已清理本次创建的临时目录'
      } catch {
        $failed = $true
        Write-Result "临时目录清理失败（已保守保留）：$runRoot"
      }
    } else {
      $failed = $true
      Write-Result "拒绝清理未通过安全校验的目录：$runRoot"
    }
  }
}

if ($failed) {
  Write-Result 'npm test 失败'
  exit 1
}
Write-Result 'npm test 通过'
exit 0
