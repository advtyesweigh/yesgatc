using Yesgatc.CertificateWorker.Models;
using Xunit;

namespace Yesgatc.CertificateWorker.Tests;

public sealed class CertificateSequenceTests
{
    [Fact]
    public void Parse_reads_the_trailing_number()
    {
        Assert.Equal(3938, SiteCalibrationRecord.ParseCertificateSequence("IND/GATC/KL/26/04/26/3938"));
    }

    [Fact]
    public void Parse_rejects_a_blank_or_non_numeric_tail()
    {
        Assert.Null(SiteCalibrationRecord.ParseCertificateSequence(""));
        Assert.Null(SiteCalibrationRecord.ParseCertificateSequence("IND/GATC/KL/26/04/26/"));
    }
}
