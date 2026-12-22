﻿﻿<#
    scripts/test/run-tests.ps1  —  测试与验收（同学 A）

    两种模式：
      -Mode engine  不依赖 MySQL：用 javac 直接编译生产代码的引擎层并执行独立验收用例
                    （scripts/test/java/EngineTestHarness.java），产出逐个场景的
                    “人工预期 / 系统实际 / 结论”明细。
      -Mode api     依赖已启动的服务（默认 http://localhost:8080）：
                    健康检查 → 13 场景自检 → 小数据集投档（含重复运行）→ 2 万数据生成与投档
                    （轮询 /status）→ 5 条硬约束与统计守恒 → 异常数据 400 → 汇总。

    示例：
      powershell -ExecutionPolicy Bypass -File scripts/test/run-tests.ps1 -Mode engine
      powershell -ExecutionPolicy Bypass -File scripts/test/run-tests.ps1 -Mode api -BaseUrl http://localhost:8080
      powershell -ExecutionPolicy Bypass -File scripts/test/run-tests.ps1 -Mode api -SkipLarge

    注意：-Mode api 的 2 万数据步骤会调用 /api/dataset/generate 覆盖当前库基础数据，
          请先切换到独立测试库与端口（例如 DB_NAME=gz_admission_test、--server.port=8081）。

    退出码：0 全部通过；1 存在未通过用例（D01/D02 为历史缺陷记录，已修复；-IgnoreKnownIssues 保留用于历史回归）。
#>
param(
    [ValidateSet('api', 'engine')]
    [string]$Mode = 'api',
    [string]$BaseUrl = 'http://localhost:8080',
    [int]$Year = 2026,
    [int]$L = 492,
    [int]$G1 = 712,
    [int]$Delta = 40,
    [int]$JuniorCount = 500,
    [int]$SeniorCount = 150,
    [int]$StudentCount = 20000,
    [long]$Seed = 20261117,
    [int]$MaxBatch = 4,
    [int]$TimeoutSec = 900,
    [switch]$SkipLarge,
    [switch]$IgnoreKnownIssues,
    [string]$OutDir = 'reports/test'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$script:Results = New-Object System.Collections.ArrayList
$script:Lines = New-Object System.Collections.ArrayList
$script:KnownIssues = @('D01', 'D02')

function Write-Log {
    param([string]$Text = '')
    [void]$script:Lines.Add($Text)
    Write-Host $Text
}

function Add-Check {
    param(
        [string]$Code,
        [string]$Name,
        [string]$Expected,
        [string]$Actual,
        [bool]$Pass
    )
    [void]$script:Results.Add([pscustomobject]@{
            Code = $Code; Name = $Name; Expected = $Expected; Actual = $Actual; Pass = $Pass
        })
    $tag = if ($Pass) { 'PASS' } else { 'FAIL' }
    Write-Log ("[{0}] {1} {2}" -f $tag, $Code, $Name)
    Write-Log ("    预期：" + $Expected)
    Write-Log ("    实际：" + $Actual)
}

# ---------------------------------------------------------------- engine 模式
function Invoke-EngineMode {
    $root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
    $build = Join-Path $root '.test-build'
    $classes = Join-Path $build 'classes'
    $stubs = Join-Path $build 'stubs'

    if (-not (Get-Command javac -ErrorAction SilentlyContinue)) {
        throw '未找到 javac：请安装 JDK 21 并把 bin 加入 PATH'
    }

    # 离线编译占位注解（仅用于在没有 Maven 依赖的环境中编译，不改变任何运行逻辑）
    $stubIgnore = @'
package com.fasterxml.jackson.annotation;
public @interface JsonIgnore {}
'@
    $stubProperty = @'
package com.fasterxml.jackson.annotation;
public @interface JsonProperty { String value() default ""; }
'@
    $stubService = @'
package org.springframework.stereotype;
public @interface Service { String value() default ""; }
'@
    $stubFiles = @{}
    $stubFiles['com\fasterxml\jackson\annotation\JsonIgnore.java'] = $stubIgnore
    $stubFiles['com\fasterxml\jackson\annotation\JsonProperty.java'] = $stubProperty
    $stubFiles['org\springframework\stereotype\Service.java'] = $stubService
    foreach ($rel in $stubFiles.Keys) {
        $path = Join-Path $stubs $rel
        New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
        [IO.File]::WriteAllText($path, $stubFiles[$rel], (New-Object Text.UTF8Encoding($false)))
    }
    New-Item -ItemType Directory -Path $classes -Force | Out-Null

    $sources = @()
    $sources += (Get-ChildItem (Join-Path $root 'src\main\java\com\gzadmission\engine') -Filter *.java).FullName
    $sources += (Join-Path $root 'src\main\java\com\gzadmission\model\Dataset.java')
    $sources += (Join-Path $root 'src\main\java\com\gzadmission\service\SelfTestService.java')
    $sources += (Join-Path $root 'src\main\java\com\gzadmission\service\ValidationService.java')
    $sources += (Join-Path $root 'src\main\java\com\gzadmission\service\DatasetGenerator.java')
    $sources += (Get-ChildItem $stubs -Recurse -Filter *.java).FullName
    $sources += (Join-Path $root 'scripts\test\java\EngineTestHarness.java')

    Write-Log '=== 编译引擎层与验收用例 ==='
    & javac -encoding UTF-8 -d $classes $sources
    if ($LASTEXITCODE -ne 0) {
        throw "javac 编译失败，退出码 $LASTEXITCODE"
    }
    Write-Log '编译通过'

    $output = Join-Path $build 'test-output.txt'
    Write-Log '=== 执行验收用例 ==='
    $console = & java '-Dfile.encoding=UTF-8' -cp $classes EngineTestHarness $output
    $console | ForEach-Object { [void]$script:Lines.Add($_) }
    $console | Select-Object -Last 12 | ForEach-Object { Write-Host $_ }

    if (-not (Test-Path $output)) {
        throw '用例未产生输出文件'
    }
    $text = Get-Content $output -Raw -Encoding UTF8

    $failed = @()
    foreach ($m in [regex]::Matches($text, '(?m)^\[FAIL\]\s+(\S+)\s+(.+)$')) {
        $failed += [pscustomobject]@{ Code = $m.Groups[1].Value; Name = $m.Groups[2].Value }
    }
    $total = 0
    $passed = 0
    $mm = [regex]::Match($text, '用例总数=(\d+)\s+通过=(\d+)')
    if ($mm.Success) {
        $total = [int]$mm.Groups[1].Value
        $passed = [int]$mm.Groups[2].Value
    }

    Write-Log ''
    Write-Log '=== engine 模式汇总 ==='
    Write-Log ("用例总数={0} 通过={1} 未通过={2}" -f $total, $passed, ($total - $passed))
    foreach ($f in $failed) {
        Write-Log ("    未通过：" + $f.Code + " " + $f.Name)
    }
    return [pscustomobject]@{ Total = $total; Passed = $passed; Failed = $failed }
}

# ---------------------------------------------------------------- api 模式
function Invoke-Api {
    param(
        [string]$Method,
        [string]$Path,
        [object]$Body = $null
    )
    $uri = $BaseUrl.TrimEnd('/') + $Path
    $headers = @{ 'Accept' = 'application/json' }
    $payload = $null
    if ($null -ne $Body) {
        $json = if ($Body -is [string]) { $Body } else { $Body | ConvertTo-Json -Depth 10 -Compress }
        $payload = [Text.Encoding]::UTF8.GetBytes($json)
        $headers['Content-Type'] = 'application/json; charset=utf-8'
    }
    try {
        $resp = Invoke-WebRequest -Uri $uri -Method $Method -Headers $headers -Body $payload -UseBasicParsing -TimeoutSec 120
        $text = [Text.Encoding]::UTF8.GetString($resp.RawContentStream.ToArray())
        $obj = $null
        if (-not [string]::IsNullOrWhiteSpace($text)) { $obj = $text | ConvertFrom-Json }
        return [pscustomobject]@{ Status = [int]$resp.StatusCode; Json = $obj; Raw = $text }
    } catch {
        $response = $_.Exception.Response
        if ($null -eq $response) { throw }
        $stream = $response.GetResponseStream()
        $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)
        $body = $reader.ReadToEnd()
        $obj = $null
        if (-not [string]::IsNullOrWhiteSpace($body)) { $obj = $body | ConvertFrom-Json }
        return [pscustomobject]@{ Status = [int]$response.StatusCode; Json = $obj; Raw = $body }
    }
}

function Wait-RunFinished {
    param([string]$RunId)
    $start = Get-Date
    while (((Get-Date) - $start).TotalSeconds -lt $TimeoutSec) {
        $status = (Invoke-Api -Method GET -Path ("/api/runs/" + $RunId + "/status")).Json
        if ($null -eq $status) { throw "运行状态查询返回空：$RunId" }
        if ($status.status -eq 'finished') { return $status }
        if ($status.status -eq 'failed') { throw "运行失败：$RunId" }
        Start-Sleep -Milliseconds 500
    }
    throw "轮询超时（${TimeoutSec}s）：$RunId"
}

function Get-AdmissionSignature {
    param($Result)
    $parts = @()
    foreach ($a in $Result.admissions) {
        $parts += ($a.studentId + ':' + $a.planId + ':' + $a.batch + ':' + $a.prefOrder + ':' + $a.score)
    }
    foreach ($t in $Result.transfers) {
        $parts += ($t.fromPlanId + '->' + $t.toPlanId + ':' + $t.amount)
    }
    return ($parts -join '|')
}

function Invoke-ApiMode {
    $params = @{ year = $Year; L = $L; G1 = $G1; delta = $Delta }
    $runBody = @{ params = $params; maxBatch = $MaxBatch }

    Write-Log "=== 1. 健康检查 $BaseUrl/api/health ==="
    $health = Invoke-Api -Method GET -Path '/api/health'
    Add-Check 'A01' '服务与数据库健康' 'status=UP；database=UP' `
        ("status=" + $health.Json.status + "；database=" + $health.Json.database) `
        ($health.Status -eq 200 -and $health.Json.status -eq 'UP' -and $health.Json.database -eq 'UP')

    Write-Log ''
    Write-Log '=== 2. 13 个必测场景自检 GET /api/tests ==='
    $tests = Invoke-Api -Method GET -Path '/api/tests'
    $failedTests = @($tests.Json.results | Where-Object { -not $_.pass })
    $failedText = if ($failedTests.Count -eq 0) { '无' } else { ($failedTests | ForEach-Object { $_.code }) -join '、' }
    Add-Check 'A02' '13 场景自检全部通过' 'passed=13/13' `
        ("passed=" + $tests.Json.passed + '/' + $tests.Json.total + "；未通过=" + $failedText) `
        ($tests.Json.passed -eq $tests.Json.total -and $tests.Json.total -ge 13)

    Write-Log ''
    Write-Log '=== 3. 小数据集：连续两次投档（可重复运行） ==='
    $r1 = (Invoke-Api -Method POST -Path '/api/runs' -Body $runBody).Json
    $s1 = Wait-RunFinished -RunId $r1.runId
    $res1 = (Invoke-Api -Method GET -Path ("/api/runs/" + $r1.runId + "/result")).Json
    $r2 = (Invoke-Api -Method POST -Path '/api/runs' -Body $runBody).Json
    $s2 = Wait-RunFinished -RunId $r2.runId
    $res2 = (Invoke-Api -Method GET -Path ("/api/runs/" + $r2.runId + "/result")).Json

    Add-Check 'A03' '运行 ID 与状态流转（running→finished）' 'runId 非空；status=finished' `
        ("runId=" + $res1.runId + "；status=" + $s1.status + "；录取=" + $s1.admittedCount) `
        (-not [string]::IsNullOrWhiteSpace($res1.runId) -and $s1.status -eq 'finished')

    $sig1 = Get-AdmissionSignature -Result $res1
    $sig2 = Get-AdmissionSignature -Result $res2
    Add-Check 'A04' '同一快照重复运行结果一致、不叠加' '两次签名一致；录取明细条数相同' `
        ("签名一致=" + ($sig1 -eq $sig2) + "；明细 " + $res1.admissions.Count + "/" + $res2.admissions.Count) `
        ($sig1 -eq $sig2 -and $res1.admissions.Count -eq $res2.admissions.Count)

    $badConstraints = @($res1.constraints | Where-Object { -not $_.ok })
    Add-Check 'A05' '5 条硬约束同时满足' '5/5 通过；violations=0' `
        ($res1.constraints.Count.ToString() + '/5 通过；violations=' + $res1.violations.Count) `
        ($res1.constraints.Count -eq 5 -and $badConstraints.Count -eq 0 -and $res1.violations.Count -eq 0)

    $sumOk = ($res1.stats.admittedTotal + $res1.stats.remainingTotal) -eq $res1.stats.effectiveTotal
    Add-Check 'A06' '统计守恒：录取 + 剩余 = 有效名额' `
        ("{0}+{1}={2}" -f $res1.stats.admittedTotal, $res1.stats.remainingTotal, $res1.stats.effectiveTotal) `
        ("{0}+{1}={2}" -f $res1.stats.admittedTotal, $res1.stats.remainingTotal, $res1.stats.effectiveTotal) `
        $sumOk

    $detail = (Invoke-Api -Method GET -Path ("/api/runs/" + $r1.runId)).Json
    Add-Check 'A07' '运行快照可追溯 GET /api/runs/{runId}' '可读到 runId 与数据版本' `
        ("runId=" + $detail.runId + "；dataVersion=" + $res1.dataVersion) `
        ($detail.runId -eq $res1.runId)

    Write-Log ''
    Write-Log '=== 4. 异常数据必须被拒绝 PUT /api/dataset（重复考生编号） ==='
    $badDataset = @{
        meta          = @{ year = $Year }
        juniors       = @(@{ id = 'J1'; name = '初中J1'; kind = 'junior' })
        seniors       = @(@{ id = 'H1'; name = '高中H1'; kind = 'senior'; type = 'demonstration'; batch = 3
                hasSelfAdmission = $false; hasQuotaAllocation = $false; totalPlan = 1 })
        students      = @(
            @{ id = 'D1'; name = '甲'; juniorId = 'J1'; score = 700; tieNo = 1 },
            @{ id = 'D1'; name = '乙'; juniorId = 'J1'; score = 690; tieNo = 1 })
        plans         = @(@{ id = 'PA'; year = $Year; schoolId = 'H1'; batch = 3; category = 'unified'
                quota = 1; controlLine = $L })
        qualifications = @()
        preferences   = @()
    }
    $bad = Invoke-Api -Method PUT -Path '/api/dataset' -Body $badDataset
    Add-Check 'A08' '非法数据返回 400 且提示重复考生编号' 'HTTP 400；错误信息含“考生编号重复”' `
        ("HTTP " + $bad.Status + "；message=" + $bad.Json.message) `
        ($bad.Status -eq 400 -and $bad.Raw -like '*考生编号重复*')

    if (-not $SkipLarge) {
        Write-Log ''
        Write-Log "=== 5. 2 万数据生成与完整投档（seed=$Seed） ==="
        $genBody = @{
            year = $Year; seed = $Seed; juniorCount = $JuniorCount; seniorCount = $SeniorCount
            studentCount = $StudentCount; planEach = 0; withSelf = $true; withQuota = $true
            controlLine = $L; firstTier = $G1; delta = $Delta
        }
        $gen = (Invoke-Api -Method POST -Path '/api/dataset/generate' -Body $genBody).Json
        Write-Log ("生成摘要：studentCount=" + $gen.studentCount + " planCount=" + $gen.planCount +
            " qualificationCount=" + $gen.qualificationCount + " preferenceCount=" + $gen.preferenceCount +
            " dataVersion=" + $gen.dataVersion + " 生成耗时=" + $gen.elapsedMs + "ms")
        Add-Check 'A09' '2 万数据生成规模正确' 'studentCount=20000；planCount>0；dataVersion 非空' `
            ("studentCount=" + $gen.studentCount + "；planCount=" + $gen.planCount + "；dataVersion=" + $gen.dataVersion) `
            ($gen.studentCount -eq $StudentCount -and $gen.planCount -gt 0 -and -not [string]::IsNullOrWhiteSpace($gen.dataVersion))

        $t0 = Get-Date
        $r3 = (Invoke-Api -Method POST -Path '/api/runs' -Body $runBody).Json
        $s3 = Wait-RunFinished -RunId $r3.runId
        $elapsed = [int]((Get-Date) - $t0).TotalMilliseconds
        $res3 = (Invoke-Api -Method GET -Path ("/api/runs/" + $r3.runId + "/result")).Json

        Write-Log ("runId=" + $res3.runId + " 数据版本=" + $res3.dataVersion + " 端到端耗时=" + $elapsed + "ms")
        Write-Log ("录取=" + $res3.stats.admittedCount + "/" + $res3.stats.studentCount +
            " 完成率=" + $res3.stats.completionRate + " 有效名额=" + $res3.stats.effectiveTotal +
            " 结转=" + $res3.transfers.Count + "条")

        $badC = @($res3.constraints | Where-Object { -not $_.ok })
        Add-Check 'A10' '2 万数据：硬约束全部通过、无违规' '5/5 通过；violations=0' `
            ($res3.constraints.Count.ToString() + '/5 通过；violations=' + $res3.violations.Count) `
            ($res3.constraints.Count -eq 5 -and $badC.Count -eq 0 -and $res3.violations.Count -eq 0)

        $ok3 = ($res3.stats.admittedTotal + $res3.stats.remainingTotal) -eq $res3.stats.effectiveTotal
        Add-Check 'A11' '2 万数据：录取 + 剩余 = 有效名额' `
            ("{0}+{1}={2}" -f $res3.stats.admittedTotal, $res3.stats.remainingTotal, $res3.stats.effectiveTotal) `
            ("{0}+{1}={2}" -f $res3.stats.admittedTotal, $res3.stats.remainingTotal, $res3.stats.effectiveTotal) `
            $ok3

        $batchLines = @()
        $batchOk = $true
        foreach ($b in $res3.stats.batchStats) {
            $batchLines += ("第" + $b.batch + "批 " + $b.admitted + "/" + $b.effective)
            if ($b.remaining -lt 0) { $batchOk = $false }
        }
        Add-Check 'A12' '2 万数据：各批次无负余额' '各批次剩余 >= 0' ($batchLines -join '；') $batchOk

        $dupCheck = @($res3.admissions | Group-Object studentId | Where-Object { $_.Count -gt 1 })
        Add-Check 'A13' '2 万数据：每名考生最多录取一次' '重复录取 0 人' `
            ("重复录取 " + $dupCheck.Count + " 人") ($dupCheck.Count -eq 0)
    } else {
        Write-Log ''
        Write-Log '=== 5. 已跳过 2 万数据（-SkipLarge） ==='
    }

    Write-Log ''
    Write-Log '=== 6. 汇总 ==='
    $failed = @($script:Results | Where-Object { -not $_.Pass })
    Write-Log ("用例总数={0} 通过={1} 未通过={2}" -f $script:Results.Count, ($script:Results.Count - $failed.Count), $failed.Count)
    foreach ($f in $failed) {
        Write-Log ("    未通过：" + $f.Code + " " + $f.Name + "（预期：" + $f.Expected + "；实际：" + $f.Actual + "）")
    }
    return [pscustomobject]@{
        Total = $script:Results.Count
        Passed = $script:Results.Count - $failed.Count
        Failed = @($failed | ForEach-Object { [pscustomobject]@{ Code = $_.Code; Name = $_.Name } })
    }
}

# ---------------------------------------------------------------- 主流程
Write-Log ("测试模式={0} 时间={1}" -f $Mode, (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))
Write-Log ("规则参数 year={0} L={1} G1={2} delta={3}" -f $Year, $L, $G1, $Delta)
Write-Log ''

$summary = $null
try {
    if ($Mode -eq 'engine') {
        $summary = Invoke-EngineMode
    } else {
        $summary = Invoke-ApiMode
    }
} catch {
    Write-Log ''
    Write-Log ('执行中断：' + $_.Exception.Message)
    if ($Mode -eq 'api') {
        Write-Log '请确认服务已启动（start\start-windows.bat 或 java -jar target\admission-sim-1.0.0.jar）。'
    }
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $OutDir ("run-" + $timestamp + ".log")), ($script:Lines -join "`r`n"),
        (New-Object Text.UTF8Encoding($true)))
    exit 2
}

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$logFile = Join-Path $OutDir ("run-" + $Mode + "-" + $timestamp + ".log")
[IO.File]::WriteAllText($logFile, ($script:Lines -join "`r`n"), (New-Object Text.UTF8Encoding($true)))
Write-Log ("证据文件：" + $logFile)

$remaining = @($summary.Failed | Where-Object { $script:KnownIssues -notcontains $_.Code })
if ($summary.Failed.Count -eq 0) { exit 0 }
if ($IgnoreKnownIssues -and $remaining.Count -eq 0) {
    Write-Log '仅剩已知缺陷（D01/D02），-IgnoreKnownIssues 生效，退出码 0'
    exit 0
}
exit 1
