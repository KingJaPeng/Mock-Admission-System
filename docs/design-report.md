# 简化广州中考公办高中录取模拟系统 · 设计报告

> 课程：软件系统开发实践
> 题目：简化广州中考公办高中录取模拟系统
> 验收依据：课程设计任务书（教学简化规则）
> 说明：本报告描述实际实现的系统，不替代任务书；文中测试数据均为虚构数据。

## 1 需求与简化范围

### 1.1 建设目标

实现一个可运行、可验证的录取模拟系统：按任务书规定的批次、梯度、志愿、名额分配与结转规则完成投档，提供基础数据管理、运行前校验、结果查询、统计输出、滑档案例对照和自动化测试。

### 1.2 范围边界

| 项目 | 本课程规定 |
|---|---|
| 招生对象 | 全部考生视为具有公办高中报考资格，不区分户籍、随迁子女、应往届与学籍年限 |
| 招生地域 | 不区分区内、区外与跨区生，不设区外生比例 |
| 成绩 | 中考总分直接作为投档分，不考虑加分与参考科目等级 |
| 学校 | 仅模拟公办普通高中；每所高中只在第三或第四批之一设置统招计划 |
| 第一批 | 仅自主招生；只有第三批招生的高中才设第一批 |
| 第二批 | 名额分配，直接录入高中分给各初中的名额；只有第三批招生的高中才设第二批 |
| 其他 | 不模拟退档、放弃录取、报到注册、补录、电脑派位 |

### 1.3 计划切分

总招生计划先切第一批自主招生（如有，10%），再切总计划的 50% 作为名额分配，剩余部分为第三批统招。第四批高中只有第四批统招计划。

## 2 总体架构

系统采用前后端分离的单体结构：浏览器加载静态页面，所有基础数据读写与投档执行都调用 Spring Boot REST API；MySQL 是唯一数据源，页面不保存本地业务数据。

```mermaid
flowchart LR
    U[浏览器页面<br/>HTML/CSS/JS] -->|REST JSON| C[ApiController]
    C --> V[ValidationService]
    C --> R[RunService]
    R --> E[AdmissionEngine]
    C --> T[SelfTestService]
    R --> D[DatasetRepository]
    D --> M[(MySQL<br/>gz_admission)]
    C --> D
```

| 模块 | 职责 |
|---|---|
| `web/ApiController` | 数据集、运行、历史、预测试、健康检查、Excel 导入导出、编辑授权接口 |
| `service/ValidationService` | 结构校验与业务校验，服务端为准 |
| `service/RunService` | 运行前校验、参数校验、调用引擎、保存运行快照 |
| `engine/AdmissionEngine` | 批次/梯度/志愿/名额隔离/结转/统计/硬约束 |
| `repo/DatasetRepository` | JdbcTemplate 读写 9 张表，事务替换数据集 |
| `service/SelfTestService` | 小数据集、人工预期与 13 个必测场景 |
| `static/*` | 页面渲染与交互，调用 API |

### 2.1 技术选型理由

- **Spring Boot 3 + Java 17**：课程要求包含前后端，Spring Boot 提供 Web、事务、校验与测试的一体化支持，启动和部署成本低。
- **MySQL**：关系型数据库，可用外键、唯一约束和视图表达录取业务的名额守恒与“每人最多录取一次”。
- **JdbcTemplate 而非 ORM**：投档结果需要逐条核对，显式 SQL 更便于在报告中展示表结构与查询口径。
- **原生前端**：避免引入前端构建链，保证助教在只装 JDK/Maven/MySQL 的机器上可复现运行。

## 3 数据库设计

### 3.1 ER 图

```mermaid
erDiagram
    SCHOOL ||--o{ STUDENT : "初中培养学生"
    SCHOOL ||--o{ ADMISSION_PLAN : "高中设置计划"
    SCHOOL ||--o{ SELF_ADMISSION_QUALIFICATION : "高中认定资格"
    STUDENT ||--o{ PREFERENCE : "填报"
    ADMISSION_PLAN ||--o{ PREFERENCE : "被填报"
    STUDENT ||--o{ SELF_ADMISSION_QUALIFICATION : "获得资格"
    SIMULATION_RUN ||--o{ ADMISSION_RESULT : "产生"
    SIMULATION_RUN ||--o{ PLACEMENT_LOG : "记录"
    SIMULATION_RUN ||--o{ TRANSFER_LOG : "记录"
    ADMISSION_PLAN ||--o{ TRANSFER_LOG : "转出"
    ADMISSION_PLAN ||--o{ TRANSFER_LOG : "转入"

    SCHOOL {
        varchar school_id PK
        varchar school_name
        varchar school_kind
        varchar senior_type
        int zhaosheng_batch
        tinyint has_self_admission
        tinyint has_quota_allocation
        int total_plan
    }
    STUDENT {
        varchar student_id PK
        varchar student_name
        varchar junior_school_id FK
        int total_score
        int tie_break_no
    }
    ADMISSION_PLAN {
        varchar plan_id PK
        int year
        varchar school_id FK
        int batch
        varchar category
        int initial_quota
        int control_line
        varchar quota_junior_id FK
        varchar transfer_to_plan FK
    }
    SELF_ADMISSION_QUALIFICATION {
        varchar qual_id PK
        int year
        varchar student_id FK
        varchar school_id FK
        tinyint qualified
        int assessment_rank
    }
    PREFERENCE {
        varchar pref_id PK
        int year
        varchar student_id FK
        int batch
        int pref_order
        varchar target_plan_id FK
    }
    DATASET_META {
        tinyint id PK
        varchar last_edited_by
        varchar last_edited_at
    }
    SIMULATION_RUN {
        varchar run_id PK
        int run_seq
        varchar created_at
        int year
        int control_line_L
        int first_tier_G1
        int tier_gap_delta
        varchar data_version
        varchar edited_by
        longtext rule_snapshot
        longtext dataset_snapshot
        int max_batch
        int student_count
        int admitted_count
        int effective_total
        int admitted_total
        int violations
        varchar status
    }
    ADMISSION_RESULT {
        varchar result_id PK
        varchar run_id FK
        varchar student_id
        varchar plan_id
        int batch
        int pref_order
        int placement_order
        int score
        int tie_break_no
    }
    PLACEMENT_LOG {
        bigint log_id PK
        varchar run_id FK
        int placement_order
        varchar student_id
        varchar plan_id
        varchar event_type
        varchar reason
        int quota_before
        int quota_after
    }
    TRANSFER_LOG {
        varchar transfer_id PK
        varchar run_id FK
        int batch
        varchar from_plan_id
        varchar to_plan_id
        int amount
        int transfer_seq
    }
```

### 3.2 表结构说明

| 表 | 作用 | 关键约束 |
|---|---|---|
| `school` | 初中与高中统一建模 | 主键 `school_id`；`school_kind ∈ {junior, senior}`；高中统招批次仅 3 或 4 |
| `student` | 考生 | 总分 0–900；`(total_score, tie_break_no)` 唯一；所属初中外键 |
| `admission_plan` | 自招、名额分配、统招计划 | `(year, school_id, batch, quota_junior_id)` 唯一；名额分配子计划绑定生源初中 |
| `self_admission_qualification` | 自招资格与考核排名 | `(year, student_id, school_id)` 唯一；同校考核排名唯一 |
| `preference` | 志愿 | `(year, student_id, batch, pref_order)` 唯一；同一考生不可重复填同一计划 |
| `dataset_meta` | 数据集元信息 | 单行记录最后编辑人 `last_edited_by` 与编辑时间，供运行快照追溯 |
| `simulation_run` | 运行快照 | 保存规则参数、数据版本、最后编辑人与完整数据集 JSON，保证已完成运行可追溯 |
| `admission_result` | 录取明细 | `UNIQUE(run_id, student_id)` 实现硬约束①；`placement_order` 用于确定末位考生 |
| `placement_log` | 投档日志 | 记录批次、志愿序号、admit/skip、理由与操作前后余额 |
| `transfer_log` | 结转流水 | 记录来源计划、目标计划、名额与结转序号 |

历史运行表 `admission_result`、`placement_log`、`transfer_log` 对考生与计划只做逻辑引用，不设外键。这样修改或删除基础数据不会破坏已完成运行的快照；运行输入本身已完整保存在 `simulation_run.dataset_snapshot` 中。

### 3.3 校验视图

- `v_plan_balance`：按 `run_id` 汇总每计划转入、转出、录取与剩余，并给出 `balance_ok`，对应硬约束②④。
- `v_run_summary`：按运行汇总考生数、录取数、未录取数与违规数，对应硬约束⑤。

## 4 核心算法

### 4.1 梯度划分

```text
tier(score):
    if score < L: return null
    if score >= G1: return 1
    return ceil((G1 - score) / delta) + 1
```

最后一档下限为 `L`；分数等于梯度线归入较高档。计划控制线取 `max(L, 计划控制线)`。

### 4.2 投档主循环

```text
for batch in [1, 2, 3, 4]:
    若 batch 为 1：按考核排名处理自招计划
    若 batch 为 2：按（梯度, 志愿序号）处理名额分配
    若 batch 为 3/4：按（梯度, 志愿序号）处理统招
        每一轮：
            收集该轮所有未录取且满足资格/控制线的考生
            按计划分组
            组内按总分降序、同分序号升序排序
            依次录取至计划满额，其余记录跳过原因
```

关键点：**不是**按考生逐个扫描全部志愿，而是按“批次 → 梯度 → 志愿序号”组织轮次，在轮次内对同一计划的候选人排序录取。

### 4.3 名额分配隔离

名额分配计划带有 `quota_junior_id`。候选人必须满足 `student.juniorId == plan.quotaJuniorId`，否则记录“非该初中名额，不能竞争”。不同初中的名额互不挤占。

### 4.4 名额结转

1. 第一批每个计划剩余名额，转入本校第三批统招计划。
2. 第二批先按高中汇总各初中剩余名额，再逐计划转出到本校第三批统招计划，并记录该校剩余总数。
3. 结转只执行一次；第三、四批余缺不互转。
4. 有效名额 = 初始名额 + 转入 − 转出。

### 4.5 统计口径

- 最低录取分 = 该计划已录取考生总分的最小值。
- 末位考生 = 该计划 `placement_order` 最大（实际录取顺序最后）的考生，另报总分、志愿序号、同分序号。
- 二者分别计算；无人录取时均返回空值，页面显示“无”。

### 4.6 五条硬约束

| 编号 | 约束 | 实现 |
|---|---|---|
| C1 | 每人每次模拟最多录取一次 | `admission_result` 唯一键 + 引擎检查 |
| C2 | 每条计划录取人数不超过有效名额 | 录取前检查 `remaining > 0` |
| C3 | 每条录取对应有效志愿且满足资格分数 | 录取记录逐条反查志愿、分数、资格、初中 |
| C4 | 初始 + 转入 − 转出 = 已录 + 剩余 | 每个计划实时维护并断言 |
| C5 | 汇总统计与明细一致 | 结果统计与 `admissions` 明细交叉核对 |

## 5 关键界面

| 页面 | 内容 |
|---|---|
| 概览与快速开始 | 系统状态、数据版本、操作入口 |
| 基础数据管理 | 生成器（随机种子、学校难度控制线、志愿由难到易分层抽样）、Excel 导入导出（六工作表）、五类数据表格、单条新增/编辑/删除、校验结果 |
| 投档执行 | 规则参数、梯度预览、按批执行、完整运行、分批进度、结转流水、硬约束 |
| 结果查询 | 按考生/高中/初中/批次/计划查询，展示志愿处理轨迹与落选原因 |
| 统计输出 | 汇总卡片、分数分布、分计划最低分与末位考生、CSV 导出 |
| 滑档案例对照 | 调整志愿前后两次投档并排对照 |
| 预测试与验收 | 13 个场景结果、小数据集与人工预期 |
| 运行历史与快照 | 服务端保存的运行摘要、数据版本、最后编辑人、批次与违规数；可查看该次录取名单、投档日志与结转流水，录取/日志/结转均分页展示全部记录 |

基础数据的所有写操作（单条新增/修改/删除、Excel 导入、服务端生成）都需要先输入姓名和当前数据库密码。后端校验通过后发放 30 分钟有效的短期令牌，写接口要求 `X-Edit-Token`；密码只在请求内存中校验，不写入浏览器存储或服务端日志。

## 6 测试分析

### 6.1 小数据集

2 所初中、4 所高中、16 名考生；`L=600`、`G₁=700`、`Δ=40`。人工预期见页面“预测试与验收 → 查看小数据集与人工预期”。

### 6.2 必测场景

| 编号 | 场景 | 验证要点 |
|---|---|---|
| S01 | 梯度优先 | 高梯度第 2 志愿先于低梯度第 1 志愿 |
| S02 | 同梯度志愿优先 | 低分第 1 志愿先于高分第 2 志愿；最低分与末位考生分列 |
| S03 | 分数与同分顺序 | 总分降序，同分序号升序 |
| S04 | 边界分数 | 等于梯度线/控制线可录取，低 1 分不参与 |
| S05 | 自主招生 | 资格、控制线、考核排名三项同时校验 |
| S06 | 跨批次排除 | 前批录取退出，前批落选可继续 |
| S07 | 名额分配隔离 | 不能使用其他初中的名额 |
| S08 | 名额结转 | 只结转一次，重复运行不叠加 |
| S09 | 不足额与空结果 | 不强行录满，无人录取显示空值 |
| S10 | 统计口径差异 | 末位考生分数可高于最低录取分 |
| S11 | 异常输入 | 重复考生、非法分数、重复同分序号、重复志愿、无效计划 |
| S12 | 可重复运行 | 同一快照结果一致，不叠加旧录取 |
| S13 | 系统硬约束 | 5 条同时通过 |

### 6.3 测试结果

- `mvn test`：`AdmissionEngineTest`、`ExcelDataServiceTest`、`EditAuthServiceTest`、`ApiControllerAuthTest` 全部通过；13 个场景全部 PASS。
- 小数据集完整运行：录取 12 / 16 人，结转 0 条（第一、二批计划均已录满），硬约束违规 0。
- 页面端同一套测试通过 REST `/api/tests` 调用，结果与 JUnit 一致。
- 独立验收脚本 47/47 通过（2026-12-15 回归）：覆盖 13 场景、边界、异常与 2 万规模；D01、D02 已修复。

### 6.4 边界与异常

- 梯度线、控制线恰好相等的考生可进入对应档；低 1 分进入低档或不参与。
- 第四批高中设置自招/名额分配会被校验拒绝。
- 名额分配计划缺生源初中、非名额分配计划绑定初中均会被拒绝。
- 重复运行不累加录取与结转。

## 7 部署与运行

见 `README.md`。核心步骤：创建 `gz_admission` 数据库 → 设置 `DB_PASSWORD` 环境变量 → `mvn spring-boot:run` → 访问 `http://localhost:8080`。表结构由 `src/main/resources/schema.sql` 自动初始化。

## 8 分工与总结

> 本节需由小组按实际情况填写，不得虚构。建议包含成员姓名、负责模块、贡献占比、阶段计划与个人说明。

| 成员 | 负责模块 | 贡献占比 | 主要工作 |
|---|---|---|---|
| 待填写 | 需求与规则、投档引擎 | 待填写 | 规则梳理、引擎实现、测试场景 |
| 待填写 | 数据库与后端 | 待填写 | 表结构、持久化、REST API |
| 待填写 | 前端与演示 | 待填写 | 页面、查询统计、案例与演示材料 |

### 8.1 AI 使用说明

本项目在编码、测试场景整理与文档初稿环节使用了 AI 辅助。所有规则实现均以任务书为准，测试结果由 `mvn test` 与页面实际运行产生；未伪造测试结果、运行记录或协作记录。

## 9 已知限制与改进方向

- 单条数据编辑通过整体替换数据集事务保存，适合课程规模；更大规模可改为按实体增量接口。
- 数据版本哈希前后端各有一份实现，仅用于标识输入快照，不参与录取计算。
- 未实现按前 10% 考生自动计算 G₁（任务书列为选做），当前由参数输入。
- 已支持 2 万考生完整生成与投档；15 万考生仍属加分项，需继续补充结果分页、日志减量和 MySQL/Tomcat 参数调优。
