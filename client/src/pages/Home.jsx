import './Home.css'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import { useEffect, useState } from 'react'
import { deleteUrls, getBulkClicks, shortenUrl } from '../services/api';
import toast from 'react-hot-toast';
import { generateQRCode } from '../utils/generateQr';
import { addLink, MAX_PINNED, normalizeLinks, readLinks, togglePin } from '../utils/linkHistory';

export default function Home() {

    const [url, setUrl] = useState("");
    const [shortUrl, setShortUrl] = useState("");
    const [customAlias, setCustomAlias] = useState("");
    const [history, setHistory] = useState(readLinks);
    const [loading, setLoading] = useState(false);
    const [qrCode, setQrCode] = useState("");
    const [showQR, setShowQR] = useState(false);
    const [selected, setSelected] = useState([]);
    const pinnedCount = history.filter(link => link.pinned).length;

    const updateHistory = (update) => {
        const next = normalizeLinks(update(readLinks()));
        try {
            localStorage.setItem('links', JSON.stringify(next));
        } catch {
            toast.error('Could not save your links. Check browser storage permissions or space.');
            return false;
        }
        setHistory(next);
        setSelected(previous => previous.filter(code => next.some(link => link.shortCode === code)));
        return true;
    };

    const handlePin = (code) => {
        try { updateHistory(links => togglePin(links, code)); }
        catch (error) { toast.error(error.message); }
    };
    

    const handleSorten = async () => {
        try {
            const data = await shortenUrl(url, customAlias.trim() );
            if(data) {
                setShortUrl(data.short_url);
                if(customAlias.trim() && data.shortCode !== customAlias.trim()) {
                     toast(`Alias taken. Saved as ${data.shortCode}`);
                }
                setUrl("");
                setCustomAlias("");
            }
            if (data) updateHistory(links => addLink(links, data));

        } catch (error) {
            if (error.response?.status === 429) {
                alert(error.response.data.message);
                return;
            }
            console.error("Error in handleSorten : ", error);
            toast.error(error.response?.data?.error || 'Could not shorten this URL. Please try again.');
        }
    }

    const handleCopy = async (value = shortUrl) => {
        try {
            await navigator.clipboard.writeText(value);
            return toast.success("Copied to clipboard!");
        } catch (error) {

            console.error("Failed to Copy : ", error);
            toast.error('Could not copy. Select the link and copy it manually.');
        }
    }

    const handleShowQR = async () => {
    try {
        const qr = await generateQRCode(shortUrl);
        setQrCode(qr);
        setShowQR(true);
    } catch (error) {
        console.error(error);
    }
    };
    const downloadQR = () => {
        const link = document.createElement("a");

        link.href = qrCode;
        link.download = "quicklink-qr.png";

        link.click();
    };

    const handleShare = async () => {
        try {
            if (navigator.share) {
            await navigator.share({
                title: "QuickLink",
                text: "Check out this shortened URL",
                url: shortUrl,
            });
            } else {
            await navigator.clipboard.writeText(shortUrl);
            toast.success("Link copied to clipboard");
            }
        } catch (error) {
            console.error(error);
        }
    };


    useEffect(() => {
        const syncHistory = (event) => {
            if (event.key === 'links' || event.key === null) {
                setHistory(readLinks());
                setSelected([]);
            }
        };
        window.addEventListener('storage', syncHistory);
        return () => window.removeEventListener('storage', syncHistory);
    }, []);

    const refreshAnalytics = async () => {
        try {
            setLoading(true);
            const codes = history.map(
                (link) => link.shortCode
            );

            if (codes.length === 0) return;

            const response = await getBulkClicks(codes);

            const clickMap = {};

            response.data.forEach((item) => {
                clickMap[item.short_code] = item.clicks;
            });

            updateHistory(links => links.map((link) => ({
                ...link,
                clicks: clickMap[link.shortCode] ?? link.clicks ?? 0,
            })));
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async () => {
        try {
            
            await deleteUrls(selected);
            updateHistory(links => links.filter(link => !selected.includes(link.shortCode)));

            setSelected([]);
        } catch (error) {
            console.error(error);
        }
    };

  return (
    <>
    <Navbar/>
    <section className="hero">
        <h1>Shorten Your Long URLs</h1>
        <p>
            Convert long links into short, clean and
            shareable URLs instantly.
        </p>
        <div className="shortenerBox">
            <input
                type="text"
                placeholder="Paste your URL here..."
                value={url}
                onChange={(e)=> setUrl(e.target.value)}
            />
            <input
                type="text"
                placeholder="Custom alias (optional)"
                maxLength={20}
                aria-label="Custom alias: 3 to 20 letters, numbers, underscores or hyphens"
                value={customAlias}
                onChange={(e) => setCustomAlias(e.target.value)}
            />

            <button onClick={handleSorten} >
                Generate Short Link
            </button>
        </div>
        { shortUrl && (<section hidden={(shortUrl) ? false : true} className="result">

            <h3>Your Short Link :</h3>
            <div className='resultContainer'>
                <div  className="resultBox">
                    {shortUrl}
                </div>
                <button onClick={() => handleCopy()}>Copy</button>
                <button onClick={handleShowQR}>Show QR</button>
            </div>

        </section>)}
        {showQR && (
        <div className="qrContainer">
            <div className='qrBox'>
                <h3>QR Code</h3>
                <img src={qrCode} alt="QR Code" className="qrImage"/>
            </div>
            <div className="qrActions">
                <button onClick={downloadQR}>
                    Download QR
                </button>

                <button onClick={handleShare}>
                    Share QR
                </button>
            </div>
        </div>
        
        )}
    </section>
    {history.length>0 &&(<section className="history">
      <div className="historyHeader">
        <h2>Your Links</h2>

        <button
          onClick={refreshAnalytics}
          disabled={loading}
          className='refreshBtn'
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>
        <p className="pinSummary" aria-live="polite">
            {pinnedCount}/{MAX_PINNED} pinned · Pinned links stay saved when you create new links.
            {' '}Saved in this browser. Unpinning returns a link to recent history.
        </p>
        <div className="tableContainer">
        <table className="historyTable">
            <thead>
            <tr>
                <th>Original URL</th>
                <th>Short URL</th>
                <th>Clicks</th>
                <th>Favorite</th>
                <th><button  onClick={handleDelete} disabled={!selected.length}>Delete</button></th>
            </tr>
            </thead>

            <tbody>
            {history.map((link) => (
                <tr key={link.shortCode} className={link.pinned ? 'pinnedRow' : undefined}>
                <td className="originalLink">
                    {link.originalUrl}
                </td>

                <td>
                    <span className="shortLinkActions"><a
                    href={link.short_url}
                    target="_blank"
                    rel="noreferrer"
                    className="shortLink"
                    >
                    {link.short_url}
                    </a>
                    <button type="button" className="copyIconButton"
                        title="Copy short URL" aria-label={`Copy ${link.short_url}`}
                        onClick={() => handleCopy(link.short_url)}>
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                            <rect x="8" y="8" width="12" height="12" rx="2" />
                            <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
                        </svg>
                    </button></span>
                </td>

                <td className="clicks">
                    {link.clicks || 0}
                </td>
                <td>
                    <button
                        type="button"
                        className="pinButton"
                        aria-pressed={Boolean(link.pinned)}
                        aria-label={`${link.pinned ? 'Unpin' : 'Pin'} ${link.short_url}`}
                        disabled={!link.pinned && pinnedCount >= MAX_PINNED}
                        title={!link.pinned && pinnedCount >= MAX_PINNED ? 'Unpin a link to free a slot' : undefined}
                        onClick={() => handlePin(link.shortCode)}
                    >
                        {link.pinned ? 'Unpin' : 'Pin'}
                    </button>
                </td>
                <td className='checkbox'>
                    <input type="checkbox" aria-label={`Select ${link.short_url} for deletion`} checked={selected.includes(link.shortCode)} onChange={(e) => {
                        if (e.target.checked) {
                            setSelected(prev => [ ...prev, link.shortCode ]);
                        } else {
                            setSelected(prev => prev.filter(
                                code => code !== link.shortCode
                            ));
                        }
                        }}
                    />
                </td>
                </tr>
            ))}
            </tbody>
        </table>
        </div>
    </section>)}
    <section className="features">

        <div className="featureCard">
            <h3>Fast</h3>
            <p>Create short links instantly.</p>
        </div>

        <div className="featureCard">
            <h3>Easy Sharing</h3>
            <p>Share links anywhere.</p>
        </div>

        <div className="featureCard">
            <h3>Analytics</h3>
            <p>Track clicks and engagement.</p>
        </div>

    </section>
    <Footer/>
    </>
  )
}
