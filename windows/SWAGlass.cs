using System;
using System.ComponentModel;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("SWAGlass")]
[assembly: AssemblyDescription("Интерактивная стеклянная песочница")]
[assembly: AssemblyProduct("SWAGlass")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Program
{
    private static readonly Assembly Executable = Assembly.GetExecutingAssembly();

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibraryEx(string fileName, IntPtr file, uint flags);

    [STAThread]
    private static void Main(string[] arguments)
    {
        string smokeReport = arguments.Length == 2 && arguments[0] == "--smoke-test"
            ? Path.GetFullPath(arguments[1])
            : null;
        try
        {
            string appData = smokeReport == null
                ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SWAGlass")
                : Path.Combine(Path.GetDirectoryName(smokeReport), "SWAGlass-test-data");
            LoadNativeSdk(appData);
            AppDomain.CurrentDomain.AssemblyResolve += ResolveSdkAssembly;
            RunApplication(appData, smokeReport);
        }
        catch (Exception error)
        {
            ReportFailure(error, smokeReport);
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void RunApplication(string appData, string smokeReport)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new GlassWindow(appData, smokeReport))
        {
            Application.Run(window);
        }
    }

    internal static void ReportFailure(Exception error, string smokeReport)
    {
        if (smokeReport != null)
        {
            File.WriteAllText(smokeReport, error.ToString());
            Environment.ExitCode = 1;
            return;
        }

        MessageBox.Show(
            "Не удалось запустить SWAGlass. Проверьте, установлен ли Microsoft Edge WebView2 Runtime.\n\n" + error.Message,
            "SWAGlass", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    private static Assembly ResolveSdkAssembly(object sender, ResolveEventArgs request)
    {
        string fileName = new AssemblyName(request.Name).Name;
        if (fileName != "Microsoft.Web.WebView2.Core" && fileName != "Microsoft.Web.WebView2.WinForms")
        {
            return null;
        }

        return Assembly.Load(ReadResource(fileName + ".dll"));
    }

    private static void LoadNativeSdk(string appData)
    {
        byte[] loader = ReadResource("WebView2Loader.dll");
        string sdkDirectory = Path.Combine(appData, "SDK", ContentVersion(loader));
        Directory.CreateDirectory(sdkDirectory);
        string library = Path.Combine(sdkDirectory, "WebView2Loader.dll");
        if (!File.Exists(library))
        {
            string temporary = Path.Combine(sdkDirectory, Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                File.WriteAllBytes(temporary, loader);
                try
                {
                    File.Move(temporary, library);
                }
                catch (IOException)
                {
                    // Another SWAGlass instance published the same embedded loader.
                    if (!File.Exists(library))
                    {
                        throw;
                    }
                }
            }
            finally
            {
                File.Delete(temporary);
            }
        }

        const uint loadFromDllDirectoryAndSystem = 0x00000100 | 0x00000800;
        if (LoadLibraryEx(library, IntPtr.Zero, loadFromDllDirectoryAndSystem) == IntPtr.Zero)
        {
            throw new Win32Exception(Marshal.GetLastWin32Error());
        }
    }

    internal static string ContentVersion(byte[] content)
    {
        using (SHA256 sha = SHA256.Create())
        {
            return BitConverter.ToString(sha.ComputeHash(content)).Replace("-", "");
        }
    }

    internal static byte[] ReadResource(string name)
    {
        using (Stream resource = Executable.GetManifestResourceStream(name))
        using (var buffer = new MemoryStream())
        {
            if (resource == null)
            {
                throw new FileNotFoundException("Missing embedded SWAGlass resource", name);
            }

            resource.CopyTo(buffer);
            return buffer.ToArray();
        }
    }
}

internal sealed class GlassWindow : Form
{
    private const string Hostname = "swaglass.example";
    private readonly WebView2 webView;
    private readonly string appData;
    private readonly string smokeReport;
    private FormWindowState windowState;

    internal GlassWindow(string appData, string smokeReport)
    {
        this.appData = appData;
        this.smokeReport = smokeReport;
        Text = "SWAGlass";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(350, 450);
        Size available = Screen.PrimaryScreen.WorkingArea.Size;
        ClientSize = new Size(Math.Min(1280, available.Width - 38), Math.Min(850, available.Height - 66));
        BackColor = Color.FromArgb(235, 239, 245);

        if (smokeReport != null)
        {
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(SystemInformation.VirtualScreen.Right + 200, SystemInformation.VirtualScreen.Bottom + 200);
        }

        webView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(webView);
        Shown += StartWebView;
    }

    protected override bool ShowWithoutActivation { get { return smokeReport != null; } }

    private async void StartWebView(object sender, EventArgs args)
    {
        try
        {
            TraceSmoke("window shown");
            string contents = ExtractWebApp();

            TraceSmoke("creating WebView2 environment");
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(appData, "Browser"));
            if (IsDisposed)
            {
                return;
            }

            TraceSmoke("creating WebView2 controller");
            await webView.EnsureCoreWebView2Async(environment);
            if (IsDisposed)
            {
                return;
            }

            CoreWebView2 core = webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.NewWindowRequested += (view, open) => open.Handled = true;
            core.NavigationStarting += (view, navigation) =>
            {
                TraceSmoke("page navigation " + navigation.Uri);
                navigation.Cancel = !IsLocal(navigation.Uri);
            };
            core.ContainsFullScreenElementChanged += SetFullscreen;
            core.SetVirtualHostNameToFolderMapping(Hostname, contents, CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationCompleted += PageLoaded;
            core.ProcessFailed += (view, failure) => TraceSmoke("WebView2 process failed " + failure.ProcessFailedKind + ": " + failure.Reason);
            TraceSmoke("starting page navigation");
            core.Navigate("https://" + Hostname + "/index.html");
        }
        catch (Exception error)
        {
            if (!IsDisposed)
            {
                Program.ReportFailure(error, smokeReport);
                Close();
            }
        }
    }

    private string ExtractWebApp()
    {
        byte[] webBundle = Program.ReadResource("web.zip");
        string files = Path.Combine(appData, "Content", Program.ContentVersion(webBundle));
        if (Directory.Exists(files))
        {
            return files;
        }

        string scratch = files + "-" + Guid.NewGuid().ToString("N");
        try
        {
            using (var bundle = new ZipArchive(new MemoryStream(webBundle)))
            {
                bundle.ExtractToDirectory(scratch);
            }

            try
            {
                Directory.Move(scratch, files);
            }
            catch (IOException)
            {
                if (!Directory.Exists(files))
                {
                    throw;
                }
            }
        }
        finally
        {
            if (Directory.Exists(scratch))
            {
                Directory.Delete(scratch, true);
            }
        }

        return files;
    }

    private static bool IsLocal(string address)
    {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri) && uri.Scheme == "https" &&
            uri.IsDefaultPort && uri.Host == Hostname;
    }

    private void SetFullscreen(object sender, object args)
    {
        if (webView.CoreWebView2.ContainsFullScreenElement)
        {
            windowState = WindowState;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Maximized;
        }
        else
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            WindowState = windowState;
        }
    }

    private async void PageLoaded(object sender, CoreWebView2NavigationCompletedEventArgs navigation)
    {
        if (smokeReport == null)
        {
            if (navigation.IsSuccess)
            {
                webView.Focus();
            }
            return;
        }

        try
        {
            TraceSmoke("page navigation finished");
            if (!navigation.IsSuccess)
            {
                throw new InvalidOperationException(navigation.WebErrorStatus.ToString());
            }

            await Task.Delay(500);
            using (FileStream image = File.Create(Path.ChangeExtension(smokeReport, ".png")))
            {
                await webView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, image);
            }

            const string readPage = @"(function () {
                var get = document.getElementById.bind(document);
                var canvas = get('optics');
                var thickness = get('thickness');
                var light = get('light');
                var bubbles = get('bubbles');
                var firstLight = light.getAttribute('aria-checked');
                var firstBubbles = bubbles.children.length;
                thickness.value = 82;
                thickness.dispatchEvent(new Event('input', { bubbles: true }));
                light.click();
                get('add').click();
                document.querySelector('[data-shape=circle]').click();
                return {
                    title: document.title, styles: document.styleSheets.length,
                    canvas: [canvas.width, canvas.height], viewport: [innerWidth, innerHeight],
                    thicknessChanged: get('thickness-value').textContent === '82%',
                    lightChanged: firstLight !== light.getAttribute('aria-checked'),
                    bubbleAdded: bubbles.children.length === firstBubbles + 1,
                    shapeChanged: document.querySelector('[data-shape=circle]').getAttribute('aria-pressed') === 'true'
                };
            }())";
            string details = await webView.CoreWebView2.ExecuteScriptAsync(readPage);
            File.WriteAllText(smokeReport, details);
        }
        catch (Exception error)
        {
            Program.ReportFailure(error, smokeReport);
        }
        finally
        {
            Close();
        }
    }

    private void TraceSmoke(string stage)
    {
        if (smokeReport != null)
        {
            File.AppendAllText(smokeReport + ".trace", stage + Environment.NewLine);
        }
    }
}
