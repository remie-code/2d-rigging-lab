#if STAGE_HOST && STAGE_ISOLATED
using System.IO;

namespace RiggingLab.Stage3D.Motion
{
    // The renderer writes only to memory. Publish only after a clean stop,
    // so a cancelled run or failed write cannot look like a shorter capture.
    internal sealed class AutonomousLogBuffer : StreamWriter
    {
        const int Limit = 16 * 1024 * 1024;
        readonly string path;

        sealed class Storage : MemoryStream
        {
            internal Storage() : base(new byte[Limit]) => SetLength(0);

            public override void Write(byte[] buffer, int offset, int count)
            {
                if (count > Limit - Position)
                    throw new InvalidDataException("Autonomous trace exceeded 16 MiB");
                base.Write(buffer, offset, count);
            }
        }

        internal AutonomousLogBuffer(string path) : base(new Storage())
        {
            if (!Path.IsPathFullyQualified(path)) throw new InvalidDataException("Expected an absolute trace path");
            if (File.Exists(path) || File.Exists(path + ".partial"))
                throw new IOException("Expected a new trace path");
            this.path = path;
        }

        internal void Complete()
        {
            Flush();
            string pending = path + ".partial";
            using (var output = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                ((MemoryStream)BaseStream).WriteTo(output);
            File.Move(pending, path);
        }
    }
}
#endif
