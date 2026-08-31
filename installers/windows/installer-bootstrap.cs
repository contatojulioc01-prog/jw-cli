using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("JW Installer")]
[assembly: AssemblyProduct("JW")]
[assembly: AssemblyCompany("JW CLI")]
[assembly: AssemblyVersion("0.1.1.0")]
[assembly: AssemblyFileVersion("0.1.1.0")]

internal static class InstallerBootstrap
{
    [STAThread]
    private static int Main()
    {
        string temporaryDirectory = Path.Combine(Path.GetTempPath(), "jw-installer-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(temporaryDirectory);
            Assembly assembly = Assembly.GetExecutingAssembly();
            string[] resourceNames = assembly.GetManifestResourceNames();
            string scriptPath = null;
            foreach (string resourceName in resourceNames)
            {
                string fileName = resourceName.EndsWith(".ps1", StringComparison.OrdinalIgnoreCase)
                    ? resourceName.Substring(0, resourceName.Length - 4).Split('.').Last() + ".ps1"
                    : resourceName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)
                        ? resourceName.Substring(0, resourceName.Length - 4).Split('.').Last() + ".zip"
                        : Path.GetFileName(resourceName);
                string outputPath = Path.Combine(temporaryDirectory, fileName);
                using (Stream input = assembly.GetManifestResourceStream(resourceName))
                using (FileStream output = File.Create(outputPath)) { input.CopyTo(output); }
                if (fileName.EndsWith(".ps1", StringComparison.OrdinalIgnoreCase)) scriptPath = outputPath;
            }
            if (scriptPath == null) throw new InvalidOperationException("Script de instalação incorporado não encontrado.");
            ProcessStartInfo startInfo = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File \"" + scriptPath + "\"",
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Normal,
                WorkingDirectory = temporaryDirectory
            };
            using (Process process = Process.Start(startInfo)) { process.WaitForExit(); return process.ExitCode; }
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "JW Installer", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally
        {
            try { if (Directory.Exists(temporaryDirectory)) Directory.Delete(temporaryDirectory, true); } catch { }
        }
    }
}
