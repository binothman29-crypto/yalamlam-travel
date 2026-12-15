import { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { useNavigate, Link } from 'react-router-dom';
import Calendar from 'react-calendar';
import 'react-calendar/dist/Calendar.css';

const bookingRef = (id) => `YAL-${String(id).substring(0, 8).toUpperCase()}`;
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');

const EMPTY_TOUR = {
  title: '', location: '', category: '', price: '', duration: '',
  image_url: '', description: '', included: '', excluded: '', gallery: '', itinerary: '', halal_percentage: 100
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const invokeBookingEmail = async (body) => {
  const { data, error } = await supabase.functions.invoke('send-booking-email', { body });
  if (error || !data?.success) {
    throw new Error(data?.error || error?.message || 'Email request failed');
  }
  return data;
};

export default function Admin() {
  const [user, setUser] = useState(null);
  const [userRole, setUserRole] = useState(null);
  const [isStaff, setIsStaff] = useState(false);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [reviews, setReviews] = useState([]);

  const [bookings, setBookings] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [tours, setTours] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  
  const [transferRoutes, setTransferRoutes] = useState([]);
  const [loadingTransfers, setLoadingTransfers] = useState(true);
  const [newTransfer, setNewTransfer] = useState({ route_name: '', price_usd: '', vehicle_type: 'Standard Sedan' });
  
  const [editingRoute, setEditingRoute] = useState(null);
  const [routeForm, setRouteForm] = useState({});

  const [activeTab, setActiveTab] = useState('bookings');
  const [bookingsView, setBookingsView] = useState('list');
  const [selectedDate, setSelectedDate] = useState(new Date());
  
  const [editingBooking, setEditingBooking] = useState(null);
  const [bookingForm, setBookingForm] = useState({});

  const [newTour, setNewTour] = useState(EMPTY_TOUR);
  const [editingTour, setEditingTour] = useState(null);
  const [imageFile, setImageFile] = useState(null);
  const [galleryFiles, setGalleryFiles] = useState([]);

  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('manager');

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [viewingMessage, setViewingMessage] = useState(null);

  const navigate = useNavigate();

  const logActivity = async (action, details = '') => {
    if (!user) return;
    try {
      await supabase.from('activity_logs').insert([{
        user_email: user.email,
        user_name: user.user_metadata?.full_name || user.email.split('@')[0],
        action,
        details,
        user_agent: navigator.userAgent.substring(0, 200)
      }]);
    } catch (err) {
      console.error('Failed to log activity:', err);
    }
  };

  useEffect(() => {
    const checkUser = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          navigate('/login');
          return;
        }
        setUser(user);

        const { data: staffData, error } = await supabase
          .from('staff')
          .select('*')
          .ilike('email', escapeLike(user.email))
          .maybeSingle();
        if (error) console.error('Staff lookup failed:', error);

        if (staffData) {
          setIsStaff(true);
          setUserRole(staffData.role || 'staff');
          fetchData();
          fetchStaff();
          logActivity('Logged in', `User logged into admin dashboard`);
        } else {
          alert("Access Denied: Your account is not authorized to view this dashboard.");
          await supabase.auth.signOut();
          navigate('/login');
        }
      } finally {
        setLoadingAuth(false);
      }
    };
    checkUser();
  }, [navigate]);

    const markContactRead = async (id, current) => {
    const { error } = await supabase.from('contacts').update({ is_read: !current }).eq('id', id);
    if (error) {
      alert("Could not update message status: " + error.message);
      return;
    }
    fetchData();
  };

  const fetchData = async () => {
    const [toursRes, bookingsRes, notesRes, contactsRes, reviewsRes, logsRes, transfersRes] = await Promise.all([
      supabase.from('tours').select('*').order('created_at', { ascending: false }),
      supabase.from('bookings').select('*').order('created_at', { ascending: false }),
      supabase.from('booking_notes').select('booking_id, notes'),
      supabase.from('contacts').select('*').order('created_at', { ascending: false }),
      supabase.from('reviews').select('*, tours(title)').order('created_at', { ascending: false }),
      supabase.from('activity_logs').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('transfer_routes').select('*').order('price_usd', { ascending: true }),
    ]);

    [['tours', toursRes], ['bookings', bookingsRes], ['booking_notes', notesRes], ['contacts', contactsRes], ['reviews', reviewsRes], ['transfer_routes', transfersRes]]
      .forEach(([name, res]) => { if (res.error) console.error(`Failed to load ${name}:`, res.error); });

    setTours(toursRes.data || []);

    const notesById = {};
    (notesRes.data || []).forEach(n => { notesById[n.booking_id] = n.notes; });
    setBookings((bookingsRes.data || []).map(b => ({ ...b, notes: notesById[b.id] || '' })));

    setContacts(contactsRes.data || []);
    setReviews(reviewsRes.data || []);
    setActivityLogs(logsRes.data || []);
    setTransferRoutes(transfersRes.data || []);
    setLoadingTransfers(false);
  };

  const fetchStaff = async () => {
    const { data, error } = await supabase.from('staff').select('*').order('created_at', { ascending: false });
    if (error) console.error('Failed to load staff:', error);
    setStaffList(data || []);
  };

  const handleLogout = async () => {
    await logActivity('Logged out', `User logged out of admin dashboard`);
    await supabase.auth.signOut();
    navigate('/login');
  };

  const handleExportCSV = () => {
    const headers = ['Ref', 'Date', 'First Name', 'Last Name', 'Email', 'Phone', 'Tour', 'Start Date', 'End Date', 'Status', 'Payment', 'Guests', 'Notes'];
    
    const rows = bookings.map(b => [
      bookingRef(b.id),
      new Date(b.created_at).toLocaleDateString(),
      `"${b.first_name}"`,
      `"${b.last_name}"`,
      b.email,
      b.phone,
      `"${b.destination}"`,
      b.start_date,
      b.end_date,
      b.status,
      b.payment_status || 'unpaid',
      b.guests || 1,
      `"${(b.notes || '').replace(/"/g, '""')}"`
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `yalamlam_bookings_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const sendUpcomingReminders = async () => {
    if (!window.confirm("Send reminder emails to all customers with confirmed tours in the next 48 hours?")) return;
    try {
      const result = await invokeBookingEmail({ type: 'reminders' });
      await logActivity('Sent reminders', `Sent ${result.sent} reminder(s), ${result.failed} failed`);
      if (result.sent === 0 && result.failed === 0) {
        alert("No reminders to send.");
      } else {
        alert(`✅ Sent ${result.sent} reminder(s)${result.failed ? `, ${result.failed} failed.` : '.'}`);
      }
      fetchData();
    } catch (err) {
      alert("Error sending reminders: " + err.message);
    }
  };

  const updateStatus = async (id, newStatus) => {
    const booking = bookings.find(b => b.id === id);
    const { error } = await supabase.from('bookings').update({ status: newStatus }).eq('id', id);
    if (error) {
      alert("Could not update the booking: " + error.message);
      return;
    }
    await logActivity('Updated booking status', `Booking ${bookingRef(id)} status changed from '${booking?.status}' to '${newStatus}' for ${booking?.first_name} ${booking?.last_name}`);

    if (newStatus === 'confirmed') {
      try {
        await invokeBookingEmail({ type: 'confirmation', booking_id: id });
        alert("✅ Booking confirmed and email sent!");
      } catch (err) {
        alert("Booking confirmed, but the email could not be sent: " + err.message);
      }
    } else {
      alert("Status updated!");
    }
    fetchData();
  };

  const updatePaymentStatus = async (id, newPaymentStatus) => {
    const booking = bookings.find(b => b.id === id);
    const { error } = await supabase.from('bookings').update({ payment_status: newPaymentStatus }).eq('id', id);
    if (error) {
      alert("Could not update the payment status: " + error.message);
      return;
    }
    await logActivity('Updated payment status', `Booking ${bookingRef(id)} payment changed to '${newPaymentStatus}' for ${booking?.first_name} ${booking?.last_name}`);
    fetchData();
  };

  const openEditBooking = (booking) => {
    setEditingBooking(booking);
    setBookingForm({
      status: booking.status,
      payment_status: booking.payment_status || 'unpaid',
      special_requests: booking.special_requests || '',
      notes: booking.notes || ''
    });
  };

  const handleBookingFormChange = (e) => {
    const { name, value } = e.target;
    setBookingForm(prev => ({ ...prev, [name]: value }));
  };

  const saveBookingEdits = async (e) => {
    e.preventDefault();
    const previousStatus = editingBooking.status;

    const { error } = await supabase.from('bookings').update({
      status: bookingForm.status,
      payment_status: bookingForm.payment_status,
      special_requests: bookingForm.special_requests
    }).eq('id', editingBooking.id);

    if (error) {
      alert("Could not save the booking: " + error.message);
      return;
    }

    const { error: notesError } = await supabase.from('booking_notes').upsert({
      booking_id: editingBooking.id,
      notes: bookingForm.notes,
      updated_by: user?.email || null,
      updated_at: new Date().toISOString()
    });

    await logActivity('Edited booking', `Booking ${bookingRef(editingBooking.id)} updated. Status: ${bookingForm.status}, Payment: ${bookingForm.payment_status}`);

    let message = "Booking updated successfully!";
    if (notesError) {
      console.error('Notes save failed:', notesError);
      message = "Booking saved, but the internal notes could not be saved: " + notesError.message;
    } else if (bookingForm.status === 'confirmed' && previousStatus !== 'confirmed') {
      try {
        await invokeBookingEmail({ type: 'confirmation', booking_id: editingBooking.id });
        message = "Booking updated and confirmation email sent!";
      } catch (err) {
        message = "Booking updated, but the confirmation email could not be sent: " + err.message;
      }
    }

    setEditingBooking(null);
    fetchData();
    alert(message);
  };

  const handleAddStaff = async (e) => {
    e.preventDefault();
    try {
      const { data, error } = await supabase.functions.invoke('admin-create-staff', {
        body: { 
          email: newStaffEmail.trim().toLowerCase(), 
          full_name: newStaffName.trim(), 
          role: newStaffRole
        },
      });
      if (error || !data?.success) {
        throw new Error(data?.error || error?.message || 'Failed to add staff member');
      }

      await logActivity('Added staff member', `Added ${newStaffName} (${newStaffEmail}) with role '${newStaffRole}'`);

      if (data.tempPassword) {
        alert(`Staff member added! Share this temporary password with them:\n\n${data.tempPassword}`);
      } else {
        alert('That email already had an account -- they were added to the team.');
      }

      setNewStaffEmail('');
      setNewStaffName('');
      fetchStaff();
    } catch (error) {
      alert("Error adding staff: " + error.message);
    }
  };

  const handleRemoveStaff = async (member) => {
    const warning = member.role === 'admin'
      ? `${member.email} is an ADMIN. Remove them from the team?`
      : `Remove ${member.email} from the team?`;
    if (!window.confirm(warning)) return;

    const { error } = await supabase.from('staff').delete().eq('email', member.email);
    if (error) {
      alert("Could not remove this team member: " + error.message);
      return;
    }
    await logActivity('Removed staff member', `Removed ${member.full_name || member.email} (${member.role}) from the team`);
    fetchStaff();
  };

  const handleAddTransferRoute = async (e) => {
    e.preventDefault();
    if (!newTransfer.route_name || !newTransfer.price_usd) {
      alert('Please fill in route name and price');
      return;
    }
    const dropoff = newTransfer.route_name.includes(' to ') ? newTransfer.route_name.split(' to ')[1] : newTransfer.route_name;
    
    const { error } = await supabase.from('transfer_routes').insert([{
      route_name: newTransfer.route_name,
      pickup: 'Zanzibar Airport (ZNZ)',
      dropoff: dropoff,
      vehicle_type: newTransfer.vehicle_type,
      price_usd: parseFloat(newTransfer.price_usd),
      badge: 'New',
      icon: '🚗',
      is_active: true
    }]);

    if (error) {
      alert('Error adding route: ' + error.message);
    } else {
      await logActivity('Added transfer route', `Added route: ${newTransfer.route_name} for $${newTransfer.price_usd}`);
      alert('Route added successfully!');
      setNewTransfer({ route_name: '', price_usd: '', vehicle_type: 'Standard Sedan' });
      fetchData();
    }
  };

  const openEditRoute = (route) => {
    setEditingRoute(route);
    setRouteForm({
      route_name: route.route_name || '',
      pickup: route.pickup || '',
      dropoff: route.dropoff || '',
      vehicle_type: route.vehicle_type || 'Standard Sedan',
      price_usd: route.price_usd || '',
      badge: route.badge || '',
      icon: route.icon || '🚗'
    });
  };

  const handleRouteFormChange = (e) => {
    const { name, value } = e.target;
    setRouteForm(prev => ({ ...prev, [name]: value }));
  };

  const saveRouteEdits = async (e) => {
    e.preventDefault();
    if (!routeForm.route_name || !routeForm.price_usd) {
      alert('Please fill in route name and price');
      return;
    }

    const { error } = await supabase.from('transfer_routes').update({
      route_name: routeForm.route_name,
      pickup: routeForm.pickup,
      dropoff: routeForm.dropoff,
      vehicle_type: routeForm.vehicle_type,
      price_usd: parseFloat(routeForm.price_usd),
      badge: routeForm.badge,
      icon: routeForm.icon
    }).eq('id', editingRoute.id);

    if (error) {
      alert("Could not save the route: " + error.message);
      return;
    }

    await logActivity('Edited transfer route', `Updated route: ${routeForm.route_name} to $${routeForm.price_usd}`);
    setEditingRoute(null);
    fetchData();
    alert('Route updated successfully!');
  };

  const handleDeleteTransferRoute = async (id) => {
    if (!window.confirm("Delete this transfer route?")) return;
    const { error } = await supabase.from('transfer_routes').delete().eq('id', id);
    if (error) {
      alert("Could not delete route: " + error.message);
      return;
    }
    await logActivity('Deleted transfer route', `Deleted transfer route ID: ${id}`);
    fetchData();
  };

  const handleToggleTransferStatus = async (id, currentStatus) => {
    const { error } = await supabase.from('transfer_routes').update({ is_active: !currentStatus }).eq('id', id);
    if (error) {
      alert("Could not update status: " + error.message);
      return;
    }
    fetchData();
  };

  const handleTourChange = (e) => {
    const { name, value, type } = e.target;
    setNewTour(prev => ({ ...prev, [name]: type === 'number' || type === 'range' ? Number(value) : value }));
  };

  const handleEditTour = (tour) => {
    setEditingTour(tour);
    setImageFile(null);
    setNewTour({
      title: tour.title || '',
      location: tour.location || '',
      category: tour.category || '',
      price: tour.price || '',
      duration: tour.duration || '',
      image_url: tour.image_url || '',
      description: tour.description || '',
      included: tour.included ? tour.included.join(', ') : '',
      excluded: tour.excluded ? tour.excluded.join(', ') : '',
      gallery: tour.gallery ? tour.gallery.join(', ') : '',
      itinerary: tour.itinerary ? (Array.isArray(tour.itinerary) ? tour.itinerary.join('\n') : tour.itinerary) : '',
      halal_percentage: tour.halal_percentage !== undefined ? tour.halal_percentage : 100
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleTourSubmit = async (e) => {
    e.preventDefault();
    try {
      let finalImageUrl = newTour.image_url;
      if (imageFile) {
        if (!imageFile.type.startsWith('image/')) throw new Error('Please choose an image file.');
        if (imageFile.size > MAX_IMAGE_BYTES) throw new Error('The image is larger than 5 MB.');

        const fileExt = (imageFile.name.split('.').pop() || 'jpg').toLowerCase();
        const fileName = `${Date.now()}-${crypto.randomUUID()}.${fileExt}`;
        const { error: uploadError } = await supabase.storage.from('tour-images').upload(fileName, imageFile);
        if (uploadError) throw uploadError;
        const { data } = supabase.storage.from('tour-images').getPublicUrl(fileName);
        finalImageUrl = data.publicUrl;
      }

      const includedArray = newTour.included.split(',').map(item => item.trim()).filter(item => item !== '');
      const excludedArray = newTour.excluded.split(',').map(item => item.trim()).filter(item => item !== '');
      const itineraryArray = newTour.itinerary.split('\n').map(item => item.trim()).filter(item => item !== '');

      // Upload Gallery Images to Supabase Storage
      const galleryUrls = [];
      if (galleryFiles.length > 0) {
        for (const file of galleryFiles) {
          if (file.type.startsWith('image/') && file.size <= MAX_IMAGE_BYTES) {
            const fileExt = (file.name.split('.').pop() || 'jpg').toLowerCase();
            const fileName = `gallery-${Date.now()}-${crypto.randomUUID()}.${fileExt}`;
            const { error: uploadError } = await supabase.storage.from('tour-images').upload(fileName, file);
            if (!uploadError) {
              const { data } = supabase.storage.from('tour-images').getPublicUrl(fileName);
              galleryUrls.push(data.publicUrl);
            }
          }
        }
      }

      const price = Number(newTour.price);
      if (!Number.isFinite(price) || price < 0) throw new Error('Please enter a valid price.');

      const tourData = {
        title: newTour.title.trim(),
        location: newTour.location.trim(),
        category: newTour.category,
        price,
        duration: newTour.duration.trim(),
        image_url: finalImageUrl,
        description: newTour.description,
        included: includedArray,
        excluded: excludedArray,
        gallery: galleryUrls,
        itinerary: itineraryArray,
        halal_percentage: Number(newTour.halal_percentage) || 0
      };

      const { error } = editingTour
        ? await supabase.from('tours').update(tourData).eq('id', editingTour.id)
        : await supabase.from('tours').insert([tourData]);
      if (error) throw error;

      await logActivity(
        editingTour ? 'Updated tour' : 'Created tour',
        `${editingTour ? 'Updated' : 'Created'} tour: "${newTour.title.trim()}" ($${price}) in ${newTour.location.trim()}`
      );

      setNewTour(EMPTY_TOUR);
      setImageFile(null);
      setEditingTour(null);
      fetchData();
      alert("Tour saved successfully!");
    } catch (error) {
      console.error("Error saving tour:", error);
      alert("Error saving tour: " + error.message);
    }
  };

  const handleApproveReview = async (id) => {
    const review = reviews.find(r => r.id === id);
    const { error } = await supabase.from('reviews').update({ is_approved: true }).eq('id', id);
    if (error) {
      alert("Could not approve the review: " + error.message);
      return;
    }
    await logActivity('Approved review', `Approved review by ${review?.customer_name} for "${review?.tours?.title || 'Unknown Tour'}"`);
    fetchData();
  };

  const handleDeleteReview = async (id) => {
    if (!window.confirm("Delete this review permanently?")) return;
    const review = reviews.find(r => r.id === id);
    const { error } = await supabase.from('reviews').delete().eq('id', id);
    if (error) {
      alert("Could not delete the review: " + error.message);
      return;
    }
    await logActivity('Deleted review', `Deleted review by ${review?.customer_name} for "${review?.tours?.title || 'Unknown Tour'}"`);
    fetchData();
  };

  const handleDeleteTour = async (id) => {
    if (!window.confirm("Are you sure you want to delete this tour?")) return;
    const tour = tours.find(t => t.id === id);
    const { error } = await supabase.from('tours').delete().eq('id', id);
    if (error) {
      alert("Could not delete the tour: " + error.message);
      return;
    }
    await logActivity('Deleted tour', `Deleted tour: "${tour?.title}" ($${tour?.price})`);
    fetchData();
  };

  const totalBookings = bookings.length;
  const confirmedBookings = bookings.filter(b => b.status === 'confirmed').length;
  const pendingBookings = bookings.filter(b => b.status === 'pending').length;
  const cancelledBookings = bookings.filter(b => b.status === 'cancelled').length;
  const totalContacts = contacts.length;

  const destinationCounts = {};
  bookings.forEach(booking => {
    destinationCounts[booking.destination] = (destinationCounts[booking.destination] || 0) + 1;
  });

  const topDestinations = Object.entries(destinationCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  if (loadingAuth) return <div className="min-h-screen flex items-center justify-center">Checking access...</div>;
  if (!isStaff) return null;

  const handleTabChange = (tab) => {
    setActiveTab(tab);
    setSidebarOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col lg:flex-row">
      {sidebarOpen && (
        <div onClick={() => setSidebarOpen(false)} className="fixed inset-0 bg-black/50 z-30 lg:hidden"></div>
      )}

      <aside className={`w-64 bg-safari-green text-white flex flex-col fixed lg:sticky top-0 h-screen z-40 transition-transform duration-300 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
        <div className="p-6 border-b border-white/10 flex items-center gap-3">
          <img src="/logo.png" alt="Yalamlam" className="h-10 w-10 rounded-full bg-white p-1" />
          <div>
            <h2 className="font-bold text-lg leading-tight">Yalamlam</h2>
            <p className="text-xs text-white/70">Staff Dashboard</p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto py-4">
          <div className="px-4 mb-2 text-xs font-bold text-white/50 uppercase tracking-wider">Main</div>
          
          {/* BOOKINGS: Shows only PENDING bookings */}
          <button onClick={() => handleTabChange('bookings')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'bookings' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
            <span>📅</span> Bookings 
            <span className="ml-auto bg-white/20 text-xs px-2 py-0.5 rounded-full">
              {bookings.filter(b => b.status === 'pending').length}
            </span>
          </button>
          
          {/* MESSAGES: Shows only UNREAD messages */}
          <button onClick={() => handleTabChange('contacts')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'contacts' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
            <span>💬</span> Messages 
            <span className="ml-auto bg-white/20 text-xs px-2 py-0.5 rounded-full">
              {contacts.filter(c => !c.is_read).length}
            </span>
          </button>

          {(userRole === 'admin' || userRole === 'manager') && (
            <>
              <div className="px-4 mt-6 mb-2 text-xs font-bold text-white/50 uppercase tracking-wider">Content & Data</div>
              
              <button onClick={() => handleTabChange('analytics')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'analytics' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                <span>📊</span> Analytics
              </button>
              
              {/* REVIEWS: Shows only PENDING (unapproved) reviews */}
              <button onClick={() => handleTabChange('reviews')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'reviews' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                <span>⭐</span> Reviews 
                <span className="ml-auto bg-white/20 text-xs px-2 py-0.5 rounded-full">
                  {reviews.filter(r => !r.is_approved).length}
                </span>
              </button>
              
              <button onClick={() => handleTabChange('tours')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'tours' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                <span>🏝️</span> Tours
              </button>
              <button onClick={() => handleTabChange('transfers')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'transfers' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                <span>🚗</span> Transfer Routes
              </button>
            </>
          )}

          {userRole === 'admin' && (
            <>
              <div className="px-4 mt-6 mb-2 text-xs font-bold text-white/50 uppercase tracking-wider">Administration</div>
              <button onClick={() => handleTabChange('activity')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'activity' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                <span>📋</span> Activity Log
              </button>
              <button onClick={() => handleTabChange('team')} className={`w-full text-left px-6 py-3 flex items-center gap-3 transition ${activeTab === 'team' ? 'bg-white/20 text-white border-r-4 border-safari-gold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                <span>👥</span> Team Management
              </button>
            </>
          )}
        </nav>

        <div className="p-4 border-t border-white/10 bg-black/10">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-8 h-8 rounded-full bg-safari-gold flex items-center justify-center text-white font-bold text-sm">
              {user?.email?.charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{user?.email}</p>
              <p className="text-xs text-white/60 capitalize">{userRole}</p>
            </div>
          </div>
          <button onClick={handleLogout} className="w-full bg-red-500/20 hover:bg-red-500/40 text-red-200 py-2 rounded-lg text-sm font-medium transition flex items-center justify-center gap-2">
            <span>🚪</span> Logout
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white shadow-sm sticky top-0 z-20 px-4 py-3 flex justify-between items-center border-b border-gray-200">
          <div className="flex items-center gap-3">
            <button onClick={() => setSidebarOpen(true)} className="lg:hidden p-2 rounded-lg hover:bg-gray-100 text-safari-green">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            <h1 className="text-xl font-bold text-safari-green hidden sm:block">
              {activeTab === 'bookings' && 'Customer Bookings'}
              {activeTab === 'contacts' && 'Contact Messages'}
              {activeTab === 'analytics' && 'Business Analytics'}
              {activeTab === 'reviews' && 'Manage Reviews'}
              {activeTab === 'tours' && (editingTour ? 'Edit Tour' : 'Add New Tour')}
              {activeTab === 'transfers' && 'Manage Transfer Routes'}
              {activeTab === 'activity' && 'Activity Log'}
              {activeTab === 'team' && 'Team Management'}
            </h1>
          </div>
          <div className="flex gap-2">
            <Link to="/" className="bg-safari-gold text-white px-3 py-2 rounded-lg hover:bg-yellow-600 transition text-sm font-bold flex items-center gap-1">
               <span className="hidden sm:inline">View Website</span>
            </Link>
            <Link to="/change-password" className="bg-white border border-gray-300 text-gray-700 px-3 py-2 rounded-lg hover:bg-gray-50 transition text-sm hidden sm:block">
              Change Password
            </Link>
          </div>
        </header>

        <main className="p-4 md:p-8 flex-grow">
          <div className="max-w-7xl mx-auto bg-white rounded-xl shadow-sm p-6">
            
            {activeTab === 'bookings' && (
              <div>
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                  <h2 className="text-xl font-bold text-safari-green">Customer Bookings</h2>
                  <div className="flex gap-2 flex-wrap">
                    <div className="bg-gray-100 rounded-lg p-1 flex">
                      <button onClick={() => setBookingsView('list')} className={`px-4 py-2 rounded-md text-sm font-bold transition ${bookingsView === 'list' ? 'bg-white text-safari-green shadow-sm' : 'text-gray-600'}`}>
                        📋 List View
                      </button>
                      <button onClick={() => setBookingsView('calendar')} className={`px-4 py-2 rounded-md text-sm font-bold transition ${bookingsView === 'calendar' ? 'bg-white text-safari-green shadow-sm' : 'text-gray-600'}`}>
                        📅 Calendar View
                      </button>
                    </div>
                    <button onClick={handleExportCSV} className="bg-gray-800 text-white px-4 py-2 rounded-lg text-sm font-bold hover:bg-gray-900 transition flex items-center gap-2">📥 Export CSV</button>
                    <button onClick={sendUpcomingReminders} className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-bold hover:bg-blue-700 transition flex items-center gap-2">🔔 Send 48h Reminders</button>
                  </div>
                </div>

                {bookingsView === 'list' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-gray-50 text-gray-600 text-sm uppercase">
                        <tr><th className="p-4">Date</th><th className="p-4">Customer</th><th className="p-4">Tour</th><th className="p-4">Dates</th><th className="p-4">Status</th><th className="p-4">Actions</th></tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-sm">
                        {bookings.map(booking => (
                          <tr key={booking.id} className="hover:bg-gray-50">
                            <td className="p-4 text-gray-500">{new Date(booking.created_at).toLocaleDateString()}</td>
                            <td className="p-4">
                              <div className="font-bold text-gray-800">{booking.first_name} {booking.last_name}</div>
                              <div className="text-gray-500 text-xs">{booking.email} | {booking.phone}</div>
                              <div className="text-gray-400 text-xs">{bookingRef(booking.id)}</div>
                            </td>
                            <td className="p-4 capitalize">{booking.destination}</td>
                            <td className="p-4 text-gray-600">{booking.start_date} to {booking.end_date}</td>
                            <td className="p-4">
                              <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase ${booking.status === 'confirmed' ? 'bg-green-100 text-green-700' : booking.status === 'cancelled' ? 'bg-red-100 text-red-700' : booking.status === 'completed' ? 'bg-gray-100 text-gray-700' : 'bg-yellow-100 text-yellow-700'}`}>
                                {booking.status}
                              </span>
                            </td>
                            <td className="p-4 flex flex-col gap-2">
                              <div className="flex gap-2">
                                <button onClick={() => openEditBooking(booking)} className="bg-blue-100 text-blue-700 px-2 py-1 rounded text-xs font-bold hover:bg-blue-200">Edit</button>
                                {booking.status === 'pending' && (<button onClick={() => updateStatus(booking.id, 'confirmed')} className="text-safari-green font-bold hover:underline text-xs">Confirm</button>)}
                              </div>
                              <div className="flex flex-wrap gap-1 mt-1">
                                {booking.payment_status !== 'deposit_paid' && (<button onClick={() => updatePaymentStatus(booking.id, 'deposit_paid')} className="text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded hover:bg-yellow-200">Mark Deposit</button>)}
                                {booking.payment_status !== 'fully_paid' && (<button onClick={() => updatePaymentStatus(booking.id, 'fully_paid')} className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded hover:bg-green-200">Mark Paid</button>)}  
                              </div>
                              <div className="flex gap-2 mt-1">
                                <a href={`mailto:${booking.email}`} className="text-blue-600 hover:underline text-xs">Email</a>
                                <a href={`https://wa.me/${(booking.phone || '').replace(/\D/g,'')}`} target="_blank" rel="noreferrer" className="text-green-600 hover:underline text-xs">WhatsApp</a>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {bookings.length === 0 && <p className="p-8 text-center text-gray-500">No bookings yet.</p>}
                  </div>
                )}

                {bookingsView === 'calendar' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 bg-white p-6 rounded-xl shadow-sm border border-gray-100">
                      <Calendar
                        onChange={setSelectedDate}
                        value={selectedDate}
                        tileContent={({ date, view }) => {
                          if (view === 'month') {
                            const dateStr = date.toISOString().split('T')[0];
                            const dayBookings = bookings.filter(b => b.status === 'confirmed' && (b.start_date <= dateStr && b.end_date >= dateStr));
                            if (dayBookings.length > 0) {
                              return (
                                <div className="flex justify-center mt-1">
                                  <div className="bg-safari-green text-white text-xs rounded-full w-5 h-5 flex items-center justify-center font-bold">
                                    {dayBookings.length}
                                  </div>
                                </div>
                              );
                            }
                          }
                          return null;
                        }}
                        tileClassName={({ date, view }) => {
                          if (view === 'month') {
                            const dateStr = date.toISOString().split('T')[0];
                            const hasBooking = bookings.some(b => b.status === 'confirmed' && b.start_date <= dateStr && b.end_date >= dateStr);
                            return hasBooking ? 'bg-green-50 font-bold text-safari-green' : '';
                          }
                          return null;
                        }}
                        className="w-full border-0 rounded-lg"
                      />
                    </div>

                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
                      <h3 className="text-lg font-bold text-safari-green mb-4">
                        Bookings on {selectedDate.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                      </h3>
                      {bookings.filter(b => b.status === 'confirmed' && b.start_date <= selectedDate.toISOString().split('T')[0] && b.end_date >= selectedDate.toISOString().split('T')[0]).length === 0 ? (
                        <p className="text-gray-500 text-sm">No confirmed bookings on this date.</p>
                      ) : (
                        <div className="space-y-3 max-h-[500px] overflow-y-auto pr-2">
                          {bookings.filter(b => b.status === 'confirmed' && b.start_date <= selectedDate.toISOString().split('T')[0] && b.end_date >= selectedDate.toISOString().split('T')[0]).map(booking => (
                            <div key={booking.id} className="border border-gray-200 rounded-lg p-3 hover:shadow-md transition bg-safari-sand/30">
                              <div className="flex justify-between items-start mb-2">
                                <span className="font-bold text-gray-800 text-sm">{booking.first_name} {booking.last_name}</span>
                                <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">Confirmed</span>
                              </div>
                              <p className="text-xs text-gray-600 mb-1 font-medium">{booking.destination}</p>
                              <p className="text-xs text-gray-500">Guests: {booking.guests}</p>
                              <p className="text-xs text-gray-500">{booking.start_date} to {booking.end_date}</p>
                              <div className="mt-2 pt-2 border-t border-gray-200 flex gap-2">
                                <a href={`mailto:${booking.email}`} className="text-blue-600 hover:underline text-xs">Email</a>
                                <a href={`https://wa.me/${(booking.phone || '').replace(/\D/g,'')}`} target="_blank" rel="noreferrer" className="text-green-600 hover:underline text-xs">WhatsApp</a>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

                  {activeTab === 'contacts' && (
              <div className="overflow-x-auto">
                <h2 className="text-xl font-bold text-safari-green mb-4">Contact Messages</h2>
                <table className="w-full text-left border-collapse">
                  <thead className="bg-gray-50 text-gray-600 text-sm uppercase">
                    <tr>
                      <th className="p-4">Date</th>
                      <th className="p-4">Name</th>
                      <th className="p-4">Contact</th>
                      <th className="p-4">Message</th>
                      <th className="p-4">Reply</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                      {contacts.map(contact => {
                      const emailBody = `Assalamu Alaikum ${contact.name},

Thank you for reaching out to Yalamlam Travel & Tours. We have received your message and appreciate your interest in our services.

Your message:
"${contact.message}"

Our team will review your inquiry and get back to you shortly. If you need immediate assistance, please feel free to WhatsApp us at +255 773 348 401
Warm regards,
Yalamlam Travel & Tours
www.yalamlamtravel.com
info@yalamlamtravel.com
+255 773 348 401
+255 778 265 758
+255 620 643 956
Zanzibar, Tanzania`;

                      const waBody = `Assalamu Alaikum ${contact.name}, thank you for contacting Yalamlam Travel & Tours! We received your message and will get back to you shortly. If you need immediate assistance, please let us know how we can help.`;

                      return (
                        <tr key={contact.id} className={`${contact.is_read ? '' : 'bg-yellow-50/60'} hover:bg-gray-50`}>
                          <td className="p-4 text-gray-500 whitespace-nowrap">{new Date(contact.created_at).toLocaleDateString()}</td>
                          <td className="p-4 font-bold text-gray-800">
                            {contact.name}
                            {!contact.is_read && <span className="ml-2 text-[10px] bg-safari-gold text-white px-2 py-0.5 rounded-full font-bold">NEW</span>}
                          </td>
                          <td className="p-4 text-gray-600">
                            <div>{contact.email}</div>
                            {contact.phone && <div className="text-xs text-gray-500">{contact.phone}</div>}
                          </td>
                          <td className="p-4">
                            {contact.message && contact.message.length > 80 ? (
                              <div>
                                <p className="text-gray-700 text-sm line-clamp-2">{contact.message}</p>
                                <button
                                  onClick={() => { if (!contact.is_read) markContactRead(contact.id, false); setViewingMessage(contact); }}
                                  className="text-safari-green text-xs font-bold hover:underline mt-1"
                                >
                                  View Full Message →
                                </button>
                              </div>
                            ) : (
                              <p className="text-gray-700 text-sm">{contact.message || '—'}</p>
                            )}
                          </td>
                          <td className="p-4 flex flex-col gap-1">
                            <button
                              onClick={() => markContactRead(contact.id, contact.is_read)}
                              className={`text-xs font-bold ${contact.is_read ? 'text-gray-400' : 'text-safari-green hover:underline'}`}
                            >
                              {contact.is_read ? '✓ Read' : 'Mark as Read'}
                            </button>
                            <a
                              href={`mailto:${contact.email}?subject=${encodeURIComponent('Re: Your inquiry to Yalamlam Travel & Tours')}&body=${encodeURIComponent(emailBody)}`}
                              className="text-blue-600 hover:underline text-xs font-bold"
                            >
                              ✉️ Email Reply
                            </a>
                            {contact.phone && (
                              <a
                                href={`https://wa.me/${contact.phone.replace(/\D/g, '')}?text=${encodeURIComponent(waBody)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-green-600 hover:underline text-xs font-bold"
                              >
                                💬 WhatsApp Reply
                              </a>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {contacts.length === 0 && <p className="p-8 text-center text-gray-500">No messages yet.</p>}
              </div>
            )}

            {activeTab === 'reviews' && (userRole === 'admin' || userRole === 'manager') && (
              <div className="overflow-x-auto">
                <h2 className="text-xl font-bold text-safari-green mb-4">Manage Customer Reviews</h2>
                <table className="w-full text-left border-collapse">
                  <thead className="bg-gray-50 text-gray-600 text-sm uppercase"><tr><th className="p-4">Date</th><th className="p-4">Customer</th><th className="p-4">Tour</th><th className="p-4">Rating</th><th className="p-4">Comment</th><th className="p-4">Status</th><th className="p-4">Actions</th></tr></thead>
                  <tbody className="divide-y divide-gray-100 text-sm">
                    {reviews.map(review => (
                      <tr key={review.id} className="hover:bg-gray-50">
                        <td className="p-4 text-gray-500">{new Date(review.created_at).toLocaleDateString()}</td>
                        <td className="p-4 font-bold">{review.customer_name}</td>
                        <td className="p-4 text-gray-600">{review.tours?.title || 'Unknown Tour'}</td>
                        <td className="p-4 text-yellow-500 font-bold">{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</td>
                        <td className="p-4 text-gray-700 max-w-xs truncate">{review.comment}</td>
                        <td className="p-4"><span className={`px-2 py-1 rounded-full text-xs font-bold ${review.is_approved ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>{review.is_approved ? 'Approved' : 'Pending'}</span></td>
                        <td className="p-4 flex gap-2">
                          {!review.is_approved && (<button onClick={() => handleApproveReview(review.id)} className="bg-green-100 text-green-700 px-3 py-1 rounded text-xs font-bold hover:bg-green-200">Approve</button>)}
                          <button onClick={() => handleDeleteReview(review.id)} className="bg-red-100 text-red-700 px-3 py-1 rounded text-xs font-bold hover:bg-red-200">Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {reviews.length === 0 && <p className="p-8 text-center text-gray-500">No reviews yet.</p>}
              </div>
            )}

            {activeTab === 'analytics' && (userRole === 'admin' || userRole === 'manager') && (
              <div className="space-y-8">
                <h2 className="text-2xl font-bold text-safari-green">Business Overview</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  <div className="bg-white p-6 rounded-2xl shadow-sm border-l-4 border-blue-500"><p className="text-gray-500 text-sm font-medium uppercase">Total Bookings</p><p className="text-4xl font-bold text-gray-800 mt-2">{totalBookings}</p></div>
                  <div className="bg-white p-6 rounded-2xl shadow-sm border-l-4 border-green-500"><p className="text-gray-500 text-sm font-medium uppercase">Confirmed</p><p className="text-4xl font-bold text-green-600 mt-2">{confirmedBookings}</p></div>
                  <div className="bg-white p-6 rounded-2xl shadow-sm border-l-4 border-yellow-500"><p className="text-gray-500 text-sm font-medium uppercase">Pending</p><p className="text-4xl font-bold text-yellow-600 mt-2">{pendingBookings}</p></div>
                  <div className="bg-white p-6 rounded-2xl shadow-sm border-l-4 border-purple-500"><p className="text-gray-500 text-sm font-medium uppercase">Total Messages</p><p className="text-4xl font-bold text-purple-600 mt-2">{totalContacts}</p></div>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <div className="bg-white p-6 rounded-2xl shadow-sm">
                    <h3 className="text-lg font-bold text-gray-800 mb-6">Top Destinations</h3>
                    {topDestinations.length === 0 ? (<p className="text-gray-500 text-center py-8">No booking data yet.</p>) : (
                      <div className="space-y-4">
                        {topDestinations.map(([dest, count]) => {
                          const percentage = totalBookings > 0 ? Math.round((count / totalBookings) * 100) : 0;
                          return (
                            <div key={dest}>
                              <div className="flex justify-between text-sm mb-1"><span className="font-medium text-gray-700">{dest}</span><span className="text-gray-500">{count} bookings ({percentage}%)</span></div>
                              <div className="w-full bg-gray-100 rounded-full h-3"><div className="bg-safari-green h-3 rounded-full transition-all duration-500" style={{ width: `${percentage}%` }}></div></div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div className="bg-white p-6 rounded-2xl shadow-sm">
                    <h3 className="text-lg font-bold text-gray-800 mb-6">Quick Insights</h3>
                    <div className="space-y-4">
                      <div className="flex items-start gap-4 p-4 bg-blue-50 rounded-xl">
                        <span className="text-2xl">📈</span>
                        <div><p className="font-bold text-gray-800">Conversion Rate</p><p className="text-sm text-gray-600">{totalBookings > 0 ? Math.round((confirmedBookings / totalBookings) * 100) : 0}% of all bookings are confirmed.</p></div>
                      </div>
                      <div className="flex items-start gap-4 p-4 bg-yellow-50 rounded-xl">
                        <span className="text-2xl">⏳</span>
                        <div><p className="font-bold text-gray-800">Action Required</p><p className="text-sm text-gray-600">You have {pendingBookings} pending booking(s) waiting for confirmation.</p></div>
                      </div>
                      <div className="flex items-start gap-4 p-4 bg-red-50 rounded-xl">
                        <span className="text-2xl">🚫</span>
                        <div><p className="font-bold text-gray-800">Cancellations</p><p className="text-sm text-gray-600">{cancelledBookings} booking(s) have been cancelled.</p></div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'tours' && (userRole === 'admin' || userRole === 'manager') && (
              <div>
                <h2 className="text-xl font-bold text-safari-green mb-4">{editingTour ? 'Edit Tour' : 'Add New Tour'}</h2>
                <form onSubmit={handleTourSubmit} className="space-y-4 mb-8 bg-gray-50 p-6 rounded-lg">
                  <div className="grid md:grid-cols-2 gap-4">
                    <input type="text" name="title" value={newTour.title} onChange={handleTourChange} placeholder="Tour Title" required className="p-3 border rounded-lg w-full" />
                    <input type="text" name="location" value={newTour.location} onChange={handleTourChange} placeholder="Location" required className="p-3 border rounded-lg w-full" />
                    <select name="category" value={newTour.category} onChange={handleTourChange} required className="p-3 border rounded-lg w-full">
                      <option value="">Select Category</option>
                      <option value="Zanzibar Tours">Zanzibar Tours</option>
                      <option value="Tanzania Safaris">Tanzania Safaris</option>
                      <option value="Halal Packages">Halal Packages</option>
                      <option value="Kilimanjaro">Kilimanjaro</option>
                    </select>
                    <input type="number" name="price" value={newTour.price} onChange={handleTourChange} placeholder="Price (USD)" required className="p-3 border rounded-lg w-full" />
                    <input type="text" name="duration" value={newTour.duration} onChange={handleTourChange} placeholder="Duration (e.g., 3 Days)" className="p-3 border rounded-lg w-full" />
                    
                    {/* FIXED & ORGANIZED IMAGE UPLOAD BLOCK */}
                    <div className="p-3 border rounded-lg bg-white">
                      <label className="block text-xs font-bold text-gray-500 mb-2">Tour Image</label>
                      <div className="mb-3">
                        {imageFile ? (
                          <div>
                            <img
                              src={URL.createObjectURL(imageFile)}
                              alt="New preview"
                              className="h-28 w-auto rounded-lg object-cover border"
                            />
                            <p className="text-xs text-safari-green mt-1">✅ New image selected (will replace current)</p>
                          </div>
                        ) : newTour.image_url ? (
                          <div>
                            <img
                              src={newTour.image_url}
                              alt="Current"
                              className="h-28 w-auto rounded-lg object-cover border"
                            />
                            <p className="text-xs text-gray-500 mt-1">📸 Current image (leave file empty to keep it)</p>
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 italic">No image yet</p>
                        )}
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => setImageFile(e.target.files[0] || null)}
                        className="w-full text-sm"
                      />
                    </div>
                  </div>
                  
                  <textarea name="description" value={newTour.description} onChange={handleTourChange} placeholder="Short Description" rows="2" className="p-3 border rounded-lg w-full"></textarea>
                  <div className="grid md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-gray-500 mb-1">What's Included (comma separated)</label>
                      <textarea name="included" value={newTour.included} onChange={handleTourChange} placeholder="e.g. Breakfast, Guide, Transport" rows="2" className="p-3 border rounded-lg w-full"></textarea>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-500 mb-1">What's Excluded (comma separated)</label>
                      <textarea name="excluded" value={newTour.excluded} onChange={handleTourChange} placeholder="e.g. Flights, Tips, Personal Expenses" rows="2" className="p-3 border rounded-lg w-full"></textarea>
                    </div>
                  </div>
                  <div className="p-3 border rounded-lg bg-white">
                    <label className="block text-xs font-bold text-gray-500 mb-2">Image Gallery (Upload Multiple Photos)</label>
                    
                    {/* Show existing gallery images when editing */}
                    {newTour.gallery && typeof newTour.gallery === 'string' && newTour.gallery.includes('http') && (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {newTour.gallery.split(',').map((url, idx) => (
                          <img key={idx} src={url.trim()} alt="Existing" className="h-20 w-20 object-cover rounded border" />
                        ))}
                      </div>
                    )}

                    {/* Show newly selected files */}
                    {galleryFiles.length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {galleryFiles.map((file, idx) => (
                          <img key={idx} src={URL.createObjectURL(file)} alt="New" className="h-20 w-20 object-cover rounded border" />
                        ))}
                        <p className="text-xs text-safari-green w-full mt-1">✅ {galleryFiles.length} new photo(s) selected</p>
                      </div>
                    )}

                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => setGalleryFiles(Array.from(e.target.files))}
                      className="w-full text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-500 mb-1">Day-by-Day Itinerary (one day per line)</label>
                    <textarea name="itinerary" value={newTour.itinerary} onChange={handleTourChange} placeholder="Day 1: Arrival&#10;Day 2: Safari" rows="4" className="p-3 border rounded-lg w-full font-mono text-sm"></textarea>
                  </div>
                  <div className="flex flex-col gap-4 mt-4">
                    <div className="flex flex-col gap-2">
                      <label className="text-sm font-bold text-gray-700">Halal Friendliness: <span className="text-safari-green text-lg">{newTour.halal_percentage}%</span></label>
                      <input type="range" name="halal_percentage" min="0" max="100" step="10" value={newTour.halal_percentage} onChange={handleTourChange} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-safari-green" />
                      <div className="flex justify-between text-xs text-gray-500"><span>0% (Not Halal)</span><span>50% (Partially Halal)</span><span>100% (Fully Halal)</span></div>
                    </div>
                    <button type="submit" className="bg-safari-green text-white px-6 py-2 rounded-lg font-bold hover:bg-safari-teal transition self-end">{editingTour ? 'Update Tour' : 'Add Tour'}</button>
                  </div>
                </form>
                {editingTour && (<button type="button" onClick={() => { setEditingTour(null); setImageFile(null); setNewTour(EMPTY_TOUR); }} className="text-red-500 text-sm hover:underline mt-2">Cancel Edit</button>)}
                <h3 className="text-lg font-bold text-gray-700 mb-4">All Tours</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-gray-50 text-gray-600 text-sm uppercase"><tr><th className="p-4">Tour</th><th className="p-4">Price</th><th className="p-4">Actions</th></tr></thead>
                    <tbody className="divide-y divide-gray-100 text-sm">
                      {tours.map(tour => (
                        <tr key={tour.id} className="hover:bg-gray-50">
                          <td className="p-4 font-bold">{tour.title}</td>
                          <td className="p-4">${tour.price}</td>
                          <td className="p-4 flex gap-2">
                            <button onClick={() => handleEditTour(tour)} className="bg-safari-gold text-safari-green px-3 py-1 rounded-lg text-sm hover:bg-yellow-400 transition">Edit</button>
                            <button onClick={() => handleDeleteTour(tour.id)} className="bg-red-100 text-red-700 px-3 py-1 rounded-lg text-sm hover:bg-red-200 transition">Delete</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {activeTab === 'transfers' && (userRole === 'admin' || userRole === 'manager') && (
              <div>
                <h2 className="text-xl font-bold text-safari-green mb-4">Manage Transfer Routes & Prices</h2>
                <p className="text-gray-600 mb-6 text-sm">Add, edit, or update the fixed prices shown on the public Transfers page.</p>
                
                <form onSubmit={handleAddTransferRoute} className="bg-gray-50 p-4 rounded-lg mb-6">
                  <h3 className="font-bold text-gray-700 mb-3">Add New Route</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <input 
                      type="text" 
                      placeholder="Route Name (e.g. Airport to Nungwi)" 
                      className="p-2 border rounded text-sm"
                      value={newTransfer.route_name}
                      onChange={(e) => setNewTransfer({...newTransfer, route_name: e.target.value})}
                      required
                    />
                    <input 
                      type="number" 
                      placeholder="Price USD" 
                      className="p-2 border rounded text-sm"
                      value={newTransfer.price_usd}
                      onChange={(e) => setNewTransfer({...newTransfer, price_usd: e.target.value})}
                      required
                    />
                    <select 
                      className="p-2 border rounded text-sm" 
                      value={newTransfer.vehicle_type}
                      onChange={(e) => setNewTransfer({...newTransfer, vehicle_type: e.target.value})}
                    >
                      <option value="Standard Sedan">Standard Sedan</option>
                      <option value="Family Van">Family Van</option>
                      <option value="Luxury SUV">Luxury SUV</option>
                    </select>
                    <button type="submit" className="bg-safari-green text-white rounded font-bold text-sm hover:bg-safari-teal transition">
                      + Add Route
                    </button>
                  </div>
                </form>

                <div className="overflow-x-auto">
                  {loadingTransfers ? (
                    <p className="text-center text-gray-500 py-8">Loading routes...</p>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-gray-50 text-gray-600 text-sm uppercase">
                        <tr>
                          <th className="p-4">Route</th>
                          <th className="p-4">Vehicle</th>
                          <th className="p-4">Price</th>
                          <th className="p-4">Badge</th>
                          <th className="p-4">Status</th>
                          <th className="p-4">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-sm">
                        {transferRoutes.map((route) => (
                          <tr key={route.id} className="hover:bg-gray-50">
                            <td className="p-4">
                              <div className="font-bold text-gray-800">{route.route_name}</div>
                              <div className="text-xs text-gray-500">{route.pickup} ➡️ {route.dropoff}</div>
                            </td>
                            <td className="p-4">{route.vehicle_type}</td>
                            <td className="p-4 font-bold text-safari-green">${route.price_usd}</td>
                            <td className="p-4">
                              {route.badge ? (
                                <span className={`text-xs font-bold px-2 py-1 rounded-full ${
                                  route.badge === 'Popular' ? 'bg-green-100 text-green-700' : 
                                  route.badge === 'Beach' ? 'bg-safari-gold/20 text-safari-gold' : 
                                  route.badge === 'New' ? 'bg-blue-100 text-blue-700' :
                                  'bg-gray-100 text-gray-700'
                                }`}>
                                  {route.badge}
                                </span>
                              ) : <span className="text-gray-400">—</span>}
                            </td>
                            <td className="p-4">
                              <button 
                                onClick={() => handleToggleTransferStatus(route.id, route.is_active)}
                                className={`px-3 py-1 rounded-full text-xs font-bold ${
                                  route.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
                                }`}
                              >
                                {route.is_active ? 'Active' : 'Hidden'}
                              </button>
                            </td>
                            <td className="p-4 flex gap-2">
                              <button 
                                onClick={() => openEditRoute(route)}
                                className="bg-blue-100 text-blue-700 px-3 py-1 rounded text-xs font-bold hover:bg-blue-200"
                              >
                                Edit
                              </button>
                              <button 
                                onClick={() => handleDeleteTransferRoute(route.id)}
                                className="text-red-600 hover:text-red-800 text-xs font-bold"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {!loadingTransfers && transferRoutes.length === 0 && (
                    <p className="text-center text-gray-500 py-8">No transfer routes found. Add one above!</p>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'activity' && userRole === 'admin' && (
              <div className="overflow-x-auto">
                <div className="flex justify-between items-center mb-4">
                  <div><h2 className="text-xl font-bold text-safari-green">📋 Activity Log</h2><p className="text-sm text-gray-500 mt-1">Track all staff actions for security and accountability</p></div>
                  <span className="text-xs text-gray-400">Showing last {activityLogs.length} activities</span>
                </div>
                {activityLogs.length === 0 ? (
                  <div className="text-center py-12 bg-gray-50 rounded-lg"><p className="text-gray-500 text-lg">No activity recorded yet.</p><p className="text-gray-400 text-sm mt-2">Actions will appear here as staff members use the dashboard.</p></div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-gray-50 text-gray-600 text-sm uppercase"><tr><th className="p-4">Date & Time</th><th className="p-4">Staff Member</th><th className="p-4">Action</th><th className="p-4">Details</th><th className="p-4">Device</th></tr></thead>
                    <tbody className="divide-y divide-gray-100 text-sm">
                      {activityLogs.map((log) => {
                        const actionColor = log.action.includes('Logged') ? 'bg-blue-100 text-blue-700' : log.action.includes('Created') || log.action.includes('Added') || log.action.includes('Approved') ? 'bg-green-100 text-green-700' : log.action.includes('Deleted') || log.action.includes('Removed') ? 'bg-red-100 text-red-700' : log.action.includes('Updated') || log.action.includes('Edited') ? 'bg-yellow-100 text-yellow-700' : 'bg-gray-100 text-gray-700';
                        return (
                          <tr key={log.id} className="hover:bg-gray-50">
                            <td className="p-4 text-gray-500 whitespace-nowrap">{new Date(log.created_at).toLocaleString()}</td>
                            <td className="p-4"><div className="font-bold text-gray-800">{log.user_name || 'Unknown'}</div><div className="text-gray-500 text-xs">{log.user_email}</div></td>
                            <td className="p-4"><span className={`px-2 py-1 rounded-full text-xs font-bold ${actionColor}`}>{log.action}</span></td>
                            <td className="p-4 text-gray-700 max-w-md">{log.details || '—'}</td>
                            <td className="p-4 text-gray-400 text-xs max-w-xs truncate">{log.user_agent?.includes('Chrome') ? '🌐 Chrome' : log.user_agent?.includes('Firefox') ? '🦊 Firefox' : log.user_agent?.includes('Safari') ? '🧭 Safari' : log.user_agent?.includes('Mobile') ? '📱 Mobile' : '💻 Desktop'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {activeTab === 'team' && userRole === 'admin' && (
              <div>
                <h2 className="text-xl font-bold text-safari-green mb-4">Manage Staff Access</h2>
                <p className="text-gray-600 mb-6 text-sm">Enter their name and email below. This creates their login automatically and shows you a temporary password to share with them.</p>
                <form onSubmit={handleAddStaff} className="flex flex-col md:flex-row gap-4 mb-8 bg-gray-50 p-6 rounded-lg">
                  <input type="text" value={newStaffName} onChange={(e) => setNewStaffName(e.target.value)} placeholder="Staff Member Name" required className="p-3 border rounded-lg flex-1" />
                  <input type="email" value={newStaffEmail} onChange={(e) => setNewStaffEmail(e.target.value)} placeholder="Staff Email Address" required className="p-3 border rounded-lg flex-1" />
                  <select value={newStaffRole} onChange={(e) => setNewStaffRole(e.target.value)} className="p-3 border rounded-lg md:w-48 bg-white">
                    <option value="manager">Manager (Tours, Bookings, Reviews)</option>
                    <option value="admin">Admin (Full Access)</option>
                  </select>
                  <button type="submit" className="bg-safari-green text-white px-6 py-3 rounded-lg font-bold hover:bg-safari-teal transition">Grant Access</button>
                </form>
                <h3 className="text-lg font-bold text-gray-700 mb-4">Current Team Members</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-gray-50 text-gray-600 text-sm uppercase"><tr><th className="p-4">Name</th><th className="p-4">Email</th><th className="p-4">Role</th><th className="p-4">Actions</th></tr></thead>
                    <tbody className="divide-y divide-gray-100 text-sm">
                      {staffList.map(member => (
                        <tr key={member.email} className="hover:bg-gray-50">
                          <td className="p-4 font-bold">{member.full_name || 'Unknown'}</td>
                          <td className="p-4">{member.email}</td>
                          <td className="p-4 capitalize">{member.role || 'staff'}</td>
                          <td className="p-4">
                            {member.email !== user.email && (<button onClick={() => handleRemoveStaff(member)} className="bg-red-100 text-red-700 px-3 py-1 rounded-lg text-sm hover:bg-red-200 transition">Remove</button>)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

          </div>
        </main>
      </div>

      {/* Edit Booking Modal */}
      {editingBooking && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg p-6">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold text-safari-green">Edit Booking: {editingBooking.first_name} {editingBooking.last_name}</h2>
              <button onClick={() => setEditingBooking(null)} className="text-gray-500 hover:text-red-500 text-2xl">&times;</button>
            </div>
            <form onSubmit={saveBookingEdits} className="space-y-4">
              <div><label className="block text-sm font-bold text-gray-700 mb-1">Booking Status</label><select name="status" value={bookingForm.status} onChange={handleBookingFormChange} className="w-full p-2 border rounded"><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="cancelled">Cancelled</option><option value="completed">Completed</option></select></div>
              <div><label className="block text-sm font-bold text-gray-700 mb-1">Payment Status</label><select name="payment_status" value={bookingForm.payment_status} onChange={handleBookingFormChange} className="w-full p-2 border rounded"><option value="unpaid">Unpaid</option><option value="deposit_paid">Deposit Paid</option><option value="fully_paid">Fully Paid</option></select></div>
              <div><label className="block text-sm font-bold text-gray-700 mb-1">Internal Notes (staff only)</label><textarea name="notes" value={bookingForm.notes} onChange={handleBookingFormChange} rows="3" className="w-full p-2 border rounded" placeholder="e.g., Customer prefers window seat, allergic to nuts..."></textarea></div>
              <button type="submit" className="w-full bg-safari-green text-white py-2 rounded-lg font-bold hover:bg-safari-teal">Save Changes</button>
            </form>
          </div>
        </div>
      )}

      {/* Edit Route Modal */}
      {editingRoute && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold text-safari-green">Edit Transfer Route</h2>
              <button onClick={() => setEditingRoute(null)} className="text-gray-500 hover:text-red-500 text-2xl">&times;</button>
            </div>
            <form onSubmit={saveRouteEdits} className="space-y-4">
              <div>
                <label className="block text-sm font-bold text-gray-700 mb-1">Route Name</label>
                <input type="text" name="route_name" value={routeForm.route_name} onChange={handleRouteFormChange} required className="w-full p-2 border rounded" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1">Pickup Location</label>
                  <input type="text" name="pickup" value={routeForm.pickup} onChange={handleRouteFormChange} required className="w-full p-2 border rounded" />
                </div>
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1">Drop-off Location</label>
                  <input type="text" name="dropoff" value={routeForm.dropoff} onChange={handleRouteFormChange} required className="w-full p-2 border rounded" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1">Vehicle Type</label>
                  <select name="vehicle_type" value={routeForm.vehicle_type} onChange={handleRouteFormChange} className="w-full p-2 border rounded">
                    <option value="Standard Sedan">Standard Sedan</option>
                    <option value="Family Van">Family Van</option>
                    <option value="Luxury SUV">Luxury SUV</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1">Price (USD)</label>
                  <input type="number" name="price_usd" value={routeForm.price_usd} onChange={handleRouteFormChange} required className="w-full p-2 border rounded" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1">Badge (Optional)</label>
                  <select name="badge" value={routeForm.badge} onChange={handleRouteFormChange} className="w-full p-2 border rounded">
                    <option value="">None</option>
                    <option value="Popular">Popular</option>
                    <option value="Beach">Beach</option>
                    <option value="South">South</option>
                    <option value="New">New</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-bold text-gray-700 mb-1">Icon (Emoji)</label>
                  <input type="text" name="icon" value={routeForm.icon} onChange={handleRouteFormChange} className="w-full p-2 border rounded" placeholder="e.g. ✈️, 🌴, 🌊" />
                </div>
              </div>
              <button type="submit" className="w-full bg-safari-green text-white py-2 rounded-lg font-bold hover:bg-safari-teal">Save Changes</button>
            </form>
          </div>
        </div>
      )}

            {/* View Full Message Modal */}
      {viewingMessage && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-xl font-bold text-safari-green">Message from {viewingMessage.name}</h2>
                <p className="text-sm text-gray-500 mt-1">{new Date(viewingMessage.created_at).toLocaleString()}</p>
              </div>
              <button onClick={() => setViewingMessage(null)} className="text-gray-500 hover:text-red-500 text-2xl">&times;</button>
            </div>

            <div className="space-y-3 mb-6">
              <div className="bg-gray-50 p-3 rounded-lg">
                <p className="text-xs font-bold text-gray-500 mb-1">EMAIL</p>
                <p className="text-sm text-gray-800">{viewingMessage.email}</p>
              </div>
              {viewingMessage.phone && (
                <div className="bg-gray-50 p-3 rounded-lg">
                  <p className="text-xs font-bold text-gray-500 mb-1">PHONE</p>
                  <p className="text-sm text-gray-800">{viewingMessage.phone}</p>
                </div>
              )}
              <div className="bg-safari-sand/30 p-4 rounded-lg border border-safari-gold/20">
                <p className="text-xs font-bold text-gray-500 mb-2">FULL MESSAGE</p>
                <p className="text-gray-800 whitespace-pre-wrap leading-relaxed">{viewingMessage.message}</p>
              </div>
            </div>

            <div className="flex gap-3 border-t pt-4">
              <a
                href={`mailto:${viewingMessage.email}?subject=${encodeURIComponent(`Re: Your inquiry to Yalamlam Travel & Tours`)}&body=${encodeURIComponent(`Assalamu Alaikum ${viewingMessage.name},\n\nThank you for reaching out to Yalamlam Travel & Tours.\n\nYour message:\n"${viewingMessage.message}"\n\nOur team will review your inquiry and get back to you shortly.\n\nWarm regards,\nIs-haka Ali\nDirector of Operations & Partnerships\nYalamlam Travel & Tours\nwww.yalamlamtravel.com`)}`}
                className="flex-1 bg-blue-600 text-white text-center py-2 rounded-lg font-bold hover:bg-blue-700 transition text-sm"
              >
                ✉️ Reply via Email
              </a>
              {viewingMessage.phone && (
                <a
                  href={`https://wa.me/${viewingMessage.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Assalamu Alaikum ${viewingMessage.name}, thank you for contacting Yalamlam Travel & Tours! We received your message and will get back to you shortly.`)}`
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 bg-green-600 text-white text-center py-2 rounded-lg font-bold hover:bg-green-700 transition text-sm"
                >
                  💬 Reply via WhatsApp
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}