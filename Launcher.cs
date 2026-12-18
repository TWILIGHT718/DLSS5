using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class Viewer {
    [STAThread]
    static void Main() {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string python = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            @".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe");
        try {
            var start = new ProcessStartInfo(File.Exists(python) ? python : "python", "-B serve.py") {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = root,
                RedirectStandardError = true
            };
            using (Process app = Process.Start(start)) {
                string error = app.StandardError.ReadToEnd();
                app.WaitForExit();
                if (app.ExitCode != 0) throw new Exception(error);
            }
        } catch (Exception error) {
            MessageBox.Show(error.Message, "DLSS 5", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}