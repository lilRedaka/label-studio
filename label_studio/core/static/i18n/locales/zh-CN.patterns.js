/**
 * Label Studio Simplified Chinese (zh-CN) dynamic interpolation patterns.
 * Handles strings with embedded numbers, counts, IDs, dates, and confirmation keywords.
 */
(function registerZhCNPatterns(globalScope) {
  "use strict";

  var patterns = [
    // DangerZone confirmation prompt — MUST preserve required confirmation keyword verbatim!
    {
      regex: /^To proceed, type "([^"]+)" in the field below:$/,
      replace: '如需继续，请在下方输入框中输入 "$1"：',
    },
    // Home page project progress: "5 of 10 Tasks (50%)"
    {
      regex: /^(\d[\d,]*)\s+of\s+(\d[\d,]*)\s+Tasks?\s*\((\d+%)\)$/i,
      replace: "已完成 $1 / $2 个任务 ($3)",
    },
    // Task header: "Task #123"
    {
      regex: /^Task\s+#(\d+)$/,
      replace: "任务 #$1",
    },
    // Export large project warning: "Large project detected (1,500 tasks)"
    {
      regex: /^Large project detected \(([\d,]+) tasks?\)$/,
      replace: "检测到大型项目（共 $1 个任务）",
    },
    // Import status: "3 files uploaded" / "1 file uploaded"
    {
      regex: /^(\d[\d,]*)\s+files?\s+uploaded$/i,
      replace: "已上传 $1 个文件",
    },
    // Import unsupported file error
    {
      regex: /^The filetype of file "(.+)" is not supported\.$/,
      replace: '不支持文件 "$1" 的格式。',
    },
    // Danger Zone count buttons
    {
      regex: /^Delete\s+(\d[\d,]*)\s+Annotations?$/i,
      replace: "删除 $1 条标注",
    },
    {
      regex: /^Delete\s+(\d[\d,]*)\s+Tasks?$/i,
      replace: "删除 $1 个任务",
    },
    {
      regex: /^Delete\s+(\d[\d,]*)\s+Predictions?$/i,
      replace: "删除 $1 条预测",
    },
    // Data Manager action result notifications
    {
      regex: /^Deleted\s+(\d[\d,]*)\s+tasks?$/i,
      replace: "已删除 $1 个任务",
    },
    {
      regex: /^Deleted\s+(\d[\d,]*)\s+annotations?$/i,
      replace: "已删除 $1 条标注",
    },
    {
      regex: /^Deleted\s+(\d[\d,]*)\s+predictions?$/i,
      replace: "已删除 $1 条预测",
    },
    {
      regex: /^Deleting\s+(\d[\d,]*)\s+annotations?\s+in the background$/i,
      replace: "正在后台删除 $1 条标注",
    },
    {
      regex: /^Retrieved\s+(\d[\d,]*)\s+predictions?$/i,
      replace: "已获取 $1 条预测",
    },
    // Data Manager counts & selection summaries
    {
      regex: /^(\d[\d,]*)\s+tasks?\s+selected$/i,
      replace: "已选 $1 个任务",
    },
    {
      regex: /^(\d[\d,]*)\s+items?\s+selected$/i,
      replace: "已选 $1 项",
    },
    {
      regex: /^(\d[\d,]*)\s+selected$/i,
      replace: "已选 $1 项",
    },
    {
      regex: /^(\d[\d,]*)\s+tasks?$/i,
      replace: "$1 个任务",
    },
    {
      regex: /^(\d[\d,]*)\s+annotations?$/i,
      replace: "$1 条标注",
    },
    {
      regex: /^(\d[\d,]*)\s+predictions?$/i,
      replace: "$1 条预测",
    },
    {
      regex: /^(\d[\d,]*)\s+regions?$/i,
      replace: "$1 个区域",
    },
    {
      regex: /^(\d[\d,]*)\s+comments?$/i,
      replace: "$1 条评论",
    },
    {
      regex: /^(\d[\d,]*)\s+relations?$/i,
      replace: "$1 条关系",
    },
    {
      regex: /^(\d[\d,]*)\s+filters?$/i,
      replace: "$1 个筛选",
    },
    // Pagination patterns: "Page 1 of 5", "1 - 30 of 120", "1 of 10"
    {
      regex: /^Page\s+(\d[\d,]*)\s+of\s+(\d[\d,]*)$/i,
      replace: "第 $1 / $2 页",
    },
    {
      regex: /^Showing\s+(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)\s+of\s+(\d[\d,]*)$/i,
      replace: "显示第 $1 - $2 条，共 $3 条",
    },
    {
      regex: /^(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)\s+of\s+(\d[\d,]*)$/,
      replace: "第 $1 - $2 条 / 共 $3 条",
    },
    {
      regex: /^(\d[\d,]*)\s+per\s+page$/i,
      replace: "每页 $1 条",
    },
    // Relative timestamps (date-fns / humanize)
    {
      regex: /^just now$/i,
      replace: "刚刚",
    },
    {
      regex: /^less than a minute ago$/i,
      replace: "不到 1 分钟前",
    },
    {
      regex: /^a minute ago$/i,
      replace: "1 分钟前",
    },
    {
      regex: /^(\d+)\s+seconds?\s+ago$/i,
      replace: "$1 秒前",
    },
    {
      regex: /^(\d+)\s+minutes?\s+ago$/i,
      replace: "$1 分钟前",
    },
    {
      regex: /^(?:about\s+)?an?\s+hour\s+ago$/i,
      replace: "约 1 小时前",
    },
    {
      regex: /^(?:about\s+)?(\d+)\s+hours?\s+ago$/i,
      replace: "$1 小时前",
    },
    {
      regex: /^a\s+day\s+ago$/i,
      replace: "1 天前",
    },
    {
      regex: /^(\d+)\s+days?\s+ago$/i,
      replace: "$1 天前",
    },
    {
      regex: /^(?:about\s+)?a\s+month\s+ago$/i,
      replace: "约 1 个月前",
    },
    {
      regex: /^(?:about\s+)?(\d+)\s+months?\s+ago$/i,
      replace: "$1 个月前",
    },
    {
      regex: /^(?:about\s+|over\s+|almost\s+)?a\s+year\s+ago$/i,
      replace: "约 1 年前",
    },
    {
      regex: /^(?:about\s+|over\s+|almost\s+)?(\d+)\s+years?\s+ago$/i,
      replace: "$1 年前",
    },
    // Toast / inline error prefixes
    {
      regex: /^Error:\s*(.+)$/,
      replace: "错误：$1",
    },
    // Label Studio version notifier
    {
      regex: /^New version available:\s*(.+)$/i,
      replace: "发现新版本：$1",
    },
    {
      regex: /^Current version:\s*(.+)$/i,
      replace: "当前版本：$1",
    },
    // Model version selector option: "model_name (15 predictions)"
    {
      regex: /^(.+)\s+\((\d[\d,]*)\s+predictions?\)$/,
      replace: "$1（$2 条预测）",
    },
    // Username / display name validation limits (users/forms.py)
    {
      regex: /^Please enter a username (\d+) characters or fewer in length$/,
      replace: "用户名长度不能超过 $1 个字符",
    },
    {
      regex: /^Please enter a display name (\d+) characters or fewer in length$/,
      replace: "显示名称长度不能超过 $1 个字符",
    },
  ];

  if (globalScope.LabelStudioI18n && globalScope.LabelStudioI18n.registerPatterns) {
    globalScope.LabelStudioI18n.registerPatterns("zh-CN", patterns);
  } else {
    globalScope.__LS_I18N_QUEUE__ = globalScope.__LS_I18N_QUEUE__ || [];
    globalScope.__LS_I18N_QUEUE__.push({ type: "patterns", lang: "zh-CN", data: patterns });
  }
})(typeof window !== "undefined" ? window : globalThis);
