using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Lean Quest")]
[assembly: AssemblyProduct("Lean Quest")]
[assembly: AssemblyDescription("Lean 4 证明之旅")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Launcher
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly object LogLock = new object();
    private static string data;
    private static Process child;
    private static readonly Regex Part = new Regex(@"^(.+)\.lqpart([0-9]{3})$");

    [STAThread]
    public static int Main(string[] args)
    {
        bool headless = Array.IndexOf(args, "--headless") >= 0;
        try
        {
            data = Path.GetFullPath(Environment.GetEnvironmentVariable("LEANQUEST_DATA")
                ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LeanQuest"));
            Directory.CreateDirectory(data);
            if (!File.Exists(Path.Combine(Root, "server.mjs")))
                throw new Exception("找不到游戏文件。请先将整个压缩包解压到同一个文件夹，再运行“开始游戏”。");
            if (headless) Start(delegate { });
            else OpenWithProgress();

            // The server owns the lifetime of the worker and exits after its last window closes.
            child.WaitForExit();
            if (child.ExitCode != 0) throw new Exception("游戏服务已退出。请重新启动游戏。");
            return 0;
        }
        catch (Exception error)
        {
            Log(error.ToString());
            if (!headless)
                MessageBox.Show(error.Message + "\n\n日志文件\n" + Path.Combine(data ?? Root, "launcher.log"),
                    "Lean Quest", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally
        {
            if (child != null) child.Dispose();
        }
    }

    private static void OpenWithProgress()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var blue = Color.FromArgb(36, 105, 238);
        using (var form = new Form {
            Text = "Lean Quest", ClientSize = new Size(436, 165),
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
            BackColor = Color.White, FormBorderStyle = FormBorderStyle.FixedDialog,
            ControlBox = false, StartPosition = FormStartPosition.CenterScreen
        })
        {
            var title = new Label { Text = "Lean Quest", Left = 24, Top = 20,
                Font = new Font("Segoe UI", 18, FontStyle.Bold), AutoSize = true, ForeColor = blue };
            var status = new Label { Text = "正在启动游戏…", Left = 26, Top = 75, AutoSize = true,
                Font = new Font("Microsoft YaHei UI", 10), ForeColor = Color.FromArgb(41, 60, 89) };
            var track = new Panel { Left = 29, Top = 119, Width = 378, Height = 6, BackColor = Color.FromArgb(225, 236, 250) };
            var fill = new Panel { Dock = DockStyle.Left, Width = 12, BackColor = blue };
            track.Controls.Add(fill);
            form.Controls.AddRange(new Control[] { title, status, track });
            Exception startupError = null;
            form.Shown += async delegate
            {
                try
                {
                    Action<string,int> progress = (text, percent) => form.BeginInvoke((Action)delegate {
                        status.Text = text;
                        fill.Width = track.Width * percent / 100;
                    });
                    string url = await Task.Run(() => Start(progress));
                    OpenWindow(url);
                }
                catch (Exception error) { startupError = error; }
                finally { form.Close(); }
            };
            Application.Run(form);
            if (startupError != null) throw startupError;
        }
    }

    private static void OpenWindow(string url)
    {
        foreach (var path in new[] { Environment.SpecialFolder.ProgramFilesX86,
            Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData })
        {
            string edge = Path.Combine(Environment.GetFolderPath(path), @"Microsoft\Edge\Application\msedge.exe");
            if (!File.Exists(edge)) continue;
            try
            {
                using (Process.Start(new ProcessStartInfo(edge, "--app=" + url) { UseShellExecute = false })) { }
                return;
            }
            catch (Exception e) { Log(e.Message); }
        }
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch { throw new Exception("请用浏览器打开 " + url); }
    }

    private static string Start(Action<string,int> progress)
    {
        string runtime = Unpack(progress);
        progress("正在启动本地证明服务…", 97);
        var options = new ProcessStartInfo(Path.Combine(runtime, "node.exe"), "server.mjs --desktop") {
            WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        // Avoid leaking the developer's Node or Lean settings into the portable runtime.
        foreach (var name in new[] { "LEAN_BIN", "LEAN_SYSROOT", "LEAN_PATH", "LEAN_SRC_PATH", "LEAN_CC",
            "ELAN_TOOLCHAIN", "NODE_PATH", "NODE_OPTIONS", "NODE_COMPILE_CACHE" })
            options.EnvironmentVariables.Remove(name);
        options.EnvironmentVariables["LEAN_WORKER"] = Path.Combine(runtime, @"lean\bin\ProofWorker.exe");

        string url = null;
        var ready = new ManualResetEventSlim();
        child = new Process { StartInfo = options };
        child.OutputDataReceived += (_, evt) =>
        {
            if (evt.Data == null) { ready.Set(); return; }
            var m = Regex.Match(evt.Data, @"^LEANQUEST_URL=(http://127\.0\.0\.1:[1-9][0-9]{0,4}/?)$");
            if (!m.Success) return;
            url = m.Groups[1].Value;
            Log(evt.Data);
            ready.Set();
        };
        child.ErrorDataReceived += (_, evt) => { if (evt.Data != null) Log(evt.Data); };
        child.Start();
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        if (!ready.Wait(60000) || url == null)
            throw new Exception("本地服务启动失败，请确认已完整解压游戏并检查日志。");
        return url;
    }

    private static string Hash(Stream input)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    private static string Unpack(Action<string,int> progress)
    {
        string source = Path.Combine(Root, "runtime");
        string manifest = Path.Combine(source, "manifest.txt");
        if (!File.Exists(manifest)) throw new Exception("缺少 runtime 文件夹。请下载并解压完整的 Windows 版。");
        byte[] contents = File.ReadAllBytes(manifest);
        string digest = Hash(new MemoryStream(contents));
        string key = digest.Substring(0, 16);
        string cache = Path.Combine(data, "runtime", key);
        progress("正在准备运行环境…", 4);
        // Serialize first-run extraction across simultaneous double-clicks.
        using (var mutex = new Mutex(false, @"Local\LeanQuest-" + key))
        {
            try { mutex.WaitOne(); } catch (AbandonedMutexException) { }
            try
            {
                string marker = Path.Combine(cache, ".ready");
                if (File.Exists(marker) && File.ReadAllText(marker) == digest && HasRuntime(cache)) return cache;
                var lines = Encoding.ASCII.GetString(contents).Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                if (lines.Length == 0) throw new InvalidDataException("运行文件清单为空。");

                string stage = cache + ".tmp-" + Guid.NewGuid().ToString("N");
                Directory.CreateDirectory(stage);
                try
                {
                    var blocks = new Dictionary<string,int>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 0; i < lines.Length; i++)
                    {
                        var item = Regex.Match(lines[i], @"^([a-f0-9]{64})  (part-[0-9]{3}\.zip)$");
                        if (!item.Success) throw new InvalidDataException("运行文件清单格式错误。");
                        string file = item.Groups[2].Value;
                        progress("首次启动，正在准备本地环境  " + (i+1) + " / " + lines.Length, 5 + i * 89 / lines.Length);
                        using (var stream = File.OpenRead(Path.Combine(source, file)))
                        {
                            if (Hash(stream) != item.Groups[1].Value)
                                throw new InvalidDataException(file + " 校验失败，请重新下载并完整解压游戏。");
                            stream.Position = 0;
                            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read))
                                foreach (var entry in zip.Entries) Extract(stage, entry, blocks);
                        }
                    }
                    if (!HasRuntime(stage)) throw new InvalidDataException("运行环境不完整，请重新下载游戏。");
                    File.WriteAllText(Path.Combine(stage, ".ready"), digest, Encoding.ASCII);
                    if (Directory.Exists(cache))
                        Directory.Move(cache, cache + ".incomplete-" + Guid.NewGuid().ToString("N"));
                    Directory.Move(stage, cache);
                }
                finally
                {
                    // Only the private, newly created staging directory is disposable.
                    if (Directory.Exists(stage)) Directory.Delete(stage, true);
                }
                return cache;
            }
            finally { mutex.ReleaseMutex(); }
        }
    }

    private static bool HasRuntime(string folder)
    {
        return File.Exists(Path.Combine(folder, "node.exe"))
            && File.Exists(Path.Combine(folder, @"lean\bin\ProofWorker.exe"))
            && File.Exists(Path.Combine(folder, @"lean\version.txt"));
    }

    private static void Extract(string stage, ZipArchiveEntry entry, Dictionary<string,int> blocks)
    {
        string relative = entry.FullName.Replace('/', '\\');
        bool directory = relative.EndsWith("\\");
        var chunk = Part.Match(relative);
        if (chunk.Success) relative = chunk.Groups[1].Value;
        foreach (string segment in relative.TrimEnd('\\').Split('\\'))
        {
            if (segment.Length == 0 || segment.EndsWith(".") || segment.EndsWith(" ")
                || segment.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0
                || Regex.IsMatch(segment, @"^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)", RegexOptions.IgnoreCase))
                throw new InvalidDataException("运行文件路径无效。");
        }
        string target = Path.GetFullPath(Path.Combine(stage, relative));
        if (!target.StartsWith(stage + "\\", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("运行文件路径不在缓存目录内。");
        if (directory) { Directory.CreateDirectory(target); return; }
        Directory.CreateDirectory(Path.GetDirectoryName(target));

        // The manifest orders chunks, including files too large for one repository ZIP.
        FileMode mode = FileMode.CreateNew;
        if (chunk.Success)
        {
            int previous;
            blocks.TryGetValue(target, out previous);
            if (Int32.Parse(chunk.Groups[2].Value) != previous + 1)
                throw new InvalidDataException("运行文件分块顺序错误。");
            blocks[target] = previous + 1;
            if (previous > 0) mode = FileMode.Append;
        }
        using (var input = entry.Open())
        using (var output = new FileStream(target, mode, FileAccess.Write, FileShare.None))
            input.CopyTo(output);
    }

    private static void Log(string message)
    {
        try
        {
            lock (LogLock) File.AppendAllText(Path.Combine(data, "launcher.log"),
                DateTime.Now.ToString("s") + " " + message + Environment.NewLine, Encoding.UTF8);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}
