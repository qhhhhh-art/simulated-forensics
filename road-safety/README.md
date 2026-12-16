# 模鉴 · 汇流安全预警系统

[下载并在浏览器打开 Mojian.html](https://github.com/qhhhhh-art/simulated-forensics/raw/refs/heads/main/road-safety/outputs/Mojian.html) · [返回主项目](../README.md)

## English walkthrough

Download [Mojian.html](outputs/Mojian.html) using **Download raw file** and open it in Chrome or Edge. The interface is in Chinese. No server or installation is required.

1. Open **预警工作台** (alerts) and replay M2519. At 2.7 seconds, the constant-velocity forecast predicts contact in 1.8 seconds. Select **后车减速** to explore a braking scenario.
2. Open **回归验收** (regression review). On 225 historical US-101 clips, the preset candidate cuts false alarms from 14 to 9 but misses two additional close approaches. Select M2050 or M2072 to inspect the first disagreement. Restoring the baseline low-speed weight recovers the alert for M2072 at that frame, while M2050 stays below threshold.
3. In **案例库** (cases), review feedback and assign separate training and evaluation sets. **离线训练** (offline training) builds a candidate. Only a passing candidate with two manual sign-offs can replace the local replay model.

The demo uses a scoring model and a clearance threshold of 4 metres as a proxy for risk. The Hong Kong live feed reports road segment speeds only. All per-vehicle alerts use historical or imported tracks. This research prototype has no connection to road controls.

![Mojian alert workbench showing two vehicles on US-101](workbench.png)

## 快速体验

使用 Edge 或 Chrome 打开 Mojian.html。无需安装服务。轨迹回放、反馈、训练、已有案例评测可断网使用。在“实时路况”中请求香港运输署数据，访问失败时使用带日期的快照。界面右上角的问号可查看计算口径。

1. 在“预警工作台”播放 M2519。第 2.7 秒，两车纵向速度约 59 和 46 km/h。此时按恒速外推，预计 1.80 秒后车身矩形接触。点“逐秒预测”查看位置坐标，点“后车减速”看假设条件变化后的间距。预测接触不表示现场真的发生事故。
2. 先进入“回归验收”，无需填写任何反馈就能比较预设的 V1.0 和 V2.0。点击 M2050 或 M2072 进入差异曲线，从首次分歧帧进入回放。预设候选用于压力测试，训练新候选后将被替代。
3. 在队列中选择报警案例并“填写预警反馈”。对未报警片段可用“补录漏报”，也可在“案例库”判断为正常通过。结果、天气等未核实项保留未知。对无法定性的案例勾选难判断并归档。
4. 在反馈卡下方复核，选择用途或退回修订。同一案例不能跨训练集和验收集。演示流程最少需要四段不同案例，两个集合各含风险、正常两种已复核标签。请勿为了通过审核编造结论。自动化测试使用临时浏览器及测试标签，未写入交付记录。
5. 进入“离线训练”，指定风险类权重生成候选。可再次训练生成修复版本。训练不会改动当前回放模型。回归会在同一组历史轨迹上逐帧比较候选和当前版本。候选产生新增漏报或新增误报、缺少正负样本，或训练反馈被改动，审核会被阻止。
6. 通过检查后，由研发和安全人员填写不同签署人及依据。确认仅切换本浏览器的回放模型。过往发布的验收记录可在“离线训练 → 发布记录”下载。签名用于演示，没有账户认证、权限隔离、生产发布或不可篡改审计。

## 两类数据分别使用

- 历史回放取自 [美国交通部 NGSIM 数据目录](https://data.transportation.gov/Automobiles/Next-Generation-Simulation-NGSIM-Vehicle-Trajector/8ect-6jqj) 对应的 [US-101 平滑数据项目](https://github.com/Rim-El-Ballouli/NGSIM-US-101-trajectory-dataset-smoothing)。使用 2005 年 6 月 15 日早高峰、窗口 11 的 [07:50–08:05 压缩包](https://github.com/Rim-El-Ballouli/NGSIM-US-101-trajectory-dataset-smoothing/blob/master/smoothed-dataset/window-11/0750_0805_us101_smoothed_11_.zip)。原压缩文件的 SHA-256 为 600a468430974e156d38467a9fb710e6f25d533c2d00eee05338f52a4ec30f06。
- 依据 10 Hz 时间连续性、车道持续性与横向位移筛选，配对目标车道邻车。保留 225 组不重复使用目标车辆的片段，涉及 450 个主分析车辆编号。按片段并入时的实际车道变化分为 74 组匝道合流和 151 组主线并道。14 组有货车参与。背景车辆仅供示意。每段 91 个采样点，跨度 9 秒。内置时间按洛杉矶当日夏令时显示。车头位置折算到车身中心，单位为米。屏幕纵横比例不同，车道和车辆外观均为示意。
- 实时页使用[香港特别行政区政府运输署公开数据](https://data.gov.hk/en-data/dataset/hk-td-sm_4-traffic-data-strategic-major-roads)，具体是[路段平均速度](https://resource.data.one.gov.hk/td/traffic-detectors/irnAvgSpeed-all.xml)和[道路名称表](https://static.data.gov.hk/td/traffic-data-strategic-major-roads/info/speed_segments_info.csv)。仅保留 valid 为 Y 的路段。名称匹配不上时保留路段编号。页面可见时默认每五分钟刷新，显示源时间与延迟。静态快照是 2026 年 12 月 17 日 05:25（香港时间），有 4,482 条有效记录。路段级观测没有逐车坐标，无法直接预警个体汇流冲突。数据由本应用筛选整理，政府部门未对衍生模型背书。

## 预设模型的可复查结果

以并入后 0–3 秒两车最小净距小于 4 米为近距代理标签，225 段中 16 段满足，另有 209 段未满足。预测按 1–5 秒间 41 个时刻的最高分，分值达到 50 记为报警。

| 项目 | V1.0 | V2.0（预设） |
| --- | ---: | ---: |
| 报警 | 21 | 14 |
| 近距命中 | 7 | 5 |
| 近距漏报 | 9 | 11 |
| 非近距误报 | 14 | 9 |
| 对非近距的误报率 | 6.7% | 4.3% |

两个版本有 19 段出现过逐帧分歧。新增漏报 M2050 为匝道合流，首次分歧在 3.5 秒。M2072 为主线并道，首次分歧在 1.2 秒。两段在该帧分值变化最大的一项均为低速状态。只把候选的该项权重还原，M2072 会回到报警一侧，M2050 仍低于阈值。此项实验在副本上运行，不修改模型。

## 使用边界与持久化

该版本是单机研究原型。预设初始参数、4 米代理阈值、50/75 分界及发布最低样本数都只为演示。风险分数未经校准。数据平滑、事后选段、排除极端重叠样本、同一路段与同一时段取样均可能造成偏差。近距并不等于事故或真实冲突。在线评估仍须使用独立时段、新地点、稀有事件和人工真值。当前减速推演只改变后车纵向速度。预测未模拟道路曲率、驾驶意图、交互响应和传感器误差。请勿用于道路控制或现场调度。

反馈、复核、版本和导入轨迹保存在当前浏览器本地。避免隐私窗口、移动文件及清除站点数据。通过“案例库 → 导出案例库”下载 JSON 档案。档案用于审阅和二次开发，应用当前仅支持导入单段轨迹，不提供整库恢复。请勿输入敏感个人资料。用户导入的不同编号轨迹还需人工确认独立性。

## 源码与复现

在仓库的 `road-safety` 目录中执行下列命令。生成器只使用 Node.js 内置模块，已用 Node.js 24 测试。脚本以 UTF-8 保存。无需重下原始数据。

~~~text
node work/make.cjs
node work/check-model.cjs
~~~

生成的文件位于 outputs/Mojian.html。work/index.part 是页面主体和样式，engine.js 负责预测、训练与对照，ui.js 包含交互、反馈存储、审核及路况请求。data.json 保存 225 段筛选轨迹，hk.json 保存道路表与快照。要从原压缩包再提取，放置上述压缩包为 work/data.zip，安装 Python、pandas 和 numpy，运行 python -X utf8 work/prepare.py，再重新构建。单段 JSON 字段的示例从工作台“导入轨迹”下载，内置重复轨迹将被拦截。

浏览器功能测试需要 Playwright 与 Microsoft Edge。在同一目录运行 node work/flow.cjs 测试提交、复核、持久化、训练、通过签署、导入与断网回退。运行 node work/reject.cjs 检查新增漏报被阻止、训练标签修订被发现。运行 node work/finalview.cjs 可截图并尝试真实接口。测试使用隔离的临时浏览器环境。
